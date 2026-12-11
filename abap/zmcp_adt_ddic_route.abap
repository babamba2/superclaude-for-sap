FUNCTION zmcp_adt_ddic_route
  IMPORTING
    VALUE(iv_params) TYPE string
  EXPORTING
    VALUE(ev_subrc) TYPE i
    VALUE(ev_message) TYPE string
    VALUE(ev_result) TYPE string.

* ZMCP_ADT_DDIC_ROUTE - S/4HANA, SAP_SOURCE_BACKEND=odata: the DDIC
* function modules ZMCP_ADT_DDIC_* behind ZMCP_ADT_SOURCE action DDIC.
* Fixed whitelist. Writes: Z / Y objects only, never in a production
* client, S_DEVELOP checked. CREATE never overwrites an existing object.
* CREATE also refuses a name taken in the shared type namespace.
* UPDATE (domain, data element) starts from the current definition, so
* attributes the caller did not send are kept.
* ev_subrc: 0 ok, 4 not found, 8 refused or error. Development only.

  DATA: BEGIN OF ls_in,
          fm              TYPE string,
          op              TYPE string,
          name            TYPE string,
          devclass        TYPE string,
          transport       TYPE string,
          payload_json    TYPE string,
          type            TYPE string,
          version         TYPE string,
          expect          TYPE string,
          replace_values  TYPE string,
          customer_only   TYPE string,
          active_only     TYPE string,
          include_methods TYPE string,
        END OF ls_in.
  DATA: BEGIN OF ls_doma,
          dd01v TYPE dd01v,
          dd07v TYPE STANDARD TABLE OF dd07v WITH DEFAULT KEY,
        END OF ls_doma.
  DATA: BEGIN OF ls_dtel,
          dd04v TYPE dd04v,
        END OF ls_dtel.
  DATA: ls_dd01v    TYPE dd01v,
        ls_dd04v    TYPE dd04v,
        ls_dd07v    TYPE dd07v,
        lo_struct   TYPE REF TO cl_abap_structdescr,
        ls_comp     TYPE abap_compdescr,
        lv_name     TYPE ddobjname,
        lv_tadir    TYPE tadir-obj_name,
        lv_objtype  TYPE tadir-object,
        lv_auth     TYPE c LENGTH 40,
        lv_devclass TYPE tadir-devclass,
        lv_masterl  TYPE tadir-masterlang,
        ls_t000     TYPE t000,
        lv_found    TYPE c LENGTH 30,
        lv_flag_cus TYPE string,
        lv_flag_act TYPE string,
        lv_flag_met TYPE string,
        lv_tabclass TYPE dd02l-tabclass,
        lv_state    TYPE ddgotstate,
        lv_exists   TYPE abap_bool,
        lv_write    TYPE abap_bool,
        lv_actvt    TYPE c LENGTH 2,
        lv_payload  TYPE string,
        lv_lost     TYPE string,
        lv_key      TYPE string,
        lx_root     TYPE REF TO cx_root.
  FIELD-SYMBOLS: <old> TYPE any,
                 <new> TYPE any,
                 <ls_old> TYPE any,
                 <ls_new> TYPE any.

  CLEAR: ev_subrc, ev_message, ev_result.
  /ui2/cl_json=>deserialize( EXPORTING json = iv_params CHANGING data = ls_in ).
  TRANSLATE: ls_in-fm TO UPPER CASE, ls_in-op TO UPPER CASE,
             ls_in-name TO UPPER CASE, ls_in-type TO UPPER CASE,
             ls_in-devclass TO UPPER CASE, ls_in-transport TO UPPER CASE.

  IF ls_in-name IS INITIAL OR strlen( ls_in-name ) > 30.
    ev_subrc = 8.
    ev_message = 'DDIC: name is missing or longer than 30 characters'.
    RETURN.
  ENDIF.
  lv_name = ls_in-name.
  lv_tadir = ls_in-name.

* whitelist: which object type is touched, and is it a write
  CASE ls_in-fm.
    WHEN 'TABL' OR 'DTEL' OR 'DOMA' OR 'TTYP'.
      lv_objtype = ls_in-fm.
      lv_write = abap_true.
      CASE ls_in-op.
        WHEN 'CREATE'.
          lv_actvt = '01'.
        WHEN 'UPDATE'.
          lv_actvt = '02'.
          IF ls_in-fm <> 'DOMA' AND ls_in-fm <> 'DTEL'.
            ev_subrc = 8.
            ev_message = |UPDATE of { ls_in-fm } is not supported: it would drop attributes|.
            RETURN.
          ENDIF.
        WHEN 'DELETE'.
          lv_actvt = '06'.
        WHEN OTHERS.
          ev_subrc = 8.
          ev_message = |DDIC: unsupported operation { ls_in-op }|.
          RETURN.
      ENDCASE.
    WHEN 'ACTIVATE'.
      IF ls_in-type <> 'TABL' AND ls_in-type <> 'DTEL'
         AND ls_in-type <> 'DOMA' AND ls_in-type <> 'TTYP'.
        ev_subrc = 8.
        ev_message = |DDIC: unsupported type { ls_in-type }|.
        RETURN.
      ENDIF.
      CLEAR ls_in-op.
      lv_objtype = ls_in-type.
      lv_write = abap_true.
      lv_actvt = '02'.
    WHEN 'TABL_READ' OR 'DTEL_READ' OR 'DOMA_READ'.
      CLEAR ls_in-op.
      lv_objtype = ls_in-fm(4).
      lv_actvt = '03'.
    WHEN 'BADI'.
      CLEAR ls_in-op.
      lv_actvt = '03'.
    WHEN OTHERS.
      ev_subrc = 8.
      ev_message = |DDIC: unsupported function { ls_in-fm }|.
      RETURN.
  ENDCASE.

  IF lv_write = abap_true.
    IF ls_in-name(1) <> 'Z' AND ls_in-name(1) <> 'Y'.
      ev_subrc = 8.
      ev_message = |Only Z / Y objects may be changed, not { ls_in-name }|.
      RETURN.
    ENDIF.
*   production client, or a client closed for changes / repository changes
    SELECT SINGLE * FROM t000 INTO ls_t000 WHERE mandt = sy-mandt.
    IF sy-subrc <> 0 OR ls_t000-cccategory = 'P' OR ls_t000-cccoractiv = '2'
       OR ls_t000-ccnocliind = '2' OR ls_t000-ccnocliind = '3'.
      ev_subrc = 8.
      ev_message = 'DDIC writes are refused: production or locked client (SCC4)'.
      RETURN.
    ENDIF.
  ENDIF.

  IF lv_objtype IS NOT INITIAL.
    SELECT SINGLE devclass masterlang FROM tadir INTO (lv_devclass, lv_masterl)
      WHERE pgmid = 'R3TR' AND object = lv_objtype AND obj_name = lv_tadir.
  ENDIF.
  IF ls_in-op = 'CREATE'.
    IF ls_in-devclass IS INITIAL.
      ev_subrc = 8.
      ev_message = 'CREATE needs a package'.
      RETURN.
    ENDIF.
    lv_devclass = ls_in-devclass.
    IF lv_devclass(1) <> '$' AND ls_in-transport IS INITIAL.
      ev_subrc = 8.
      ev_message = |Package { ls_in-devclass } is transportable: pass a transport request|.
      RETURN.
    ENDIF.
  ENDIF.
  lv_auth = ls_in-name.
  IF lv_objtype IS INITIAL.
    AUTHORITY-CHECK OBJECT 'S_DEVELOP'
      ID 'DEVCLASS' DUMMY
      ID 'OBJTYPE' DUMMY
      ID 'OBJNAME' DUMMY
      ID 'P_GROUP' DUMMY
      ID 'ACTVT' FIELD lv_actvt.
  ELSE.
    AUTHORITY-CHECK OBJECT 'S_DEVELOP'
      ID 'DEVCLASS' FIELD lv_devclass
      ID 'OBJTYPE' FIELD lv_objtype
      ID 'OBJNAME' FIELD lv_auth
      ID 'P_GROUP' DUMMY
      ID 'ACTVT' FIELD lv_actvt.
  ENDIF.
  IF sy-subrc <> 0.
    ev_subrc = 8.
    ev_message = |No authorization (S_DEVELOP { lv_actvt }) for { ls_in-name }|.
    RETURN.
  ENDIF.

* does the object exist, in any version?
  IF lv_write = abap_true.
    CASE lv_objtype.
      WHEN 'DOMA'.
        SELECT domname FROM dd01l INTO lv_name UP TO 1 ROWS
          WHERE domname = lv_name ORDER BY PRIMARY KEY.
        ENDSELECT.
      WHEN 'DTEL'.
        SELECT rollname FROM dd04l INTO lv_name UP TO 1 ROWS
          WHERE rollname = lv_name ORDER BY PRIMARY KEY.
        ENDSELECT.
      WHEN 'TABL'.
        SELECT tabclass FROM dd02l INTO lv_tabclass UP TO 1 ROWS
          WHERE tabname = lv_name ORDER BY PRIMARY KEY.
        ENDSELECT.
      WHEN 'TTYP'.
        SELECT typename FROM dd40l INTO lv_name UP TO 1 ROWS
          WHERE typename = lv_name ORDER BY PRIMARY KEY.
        ENDSELECT.
    ENDCASE.
    IF sy-subrc = 0.
      lv_exists = abap_true.
    ENDIF.
    lv_name = ls_in-name.
    IF ls_in-op = 'CREATE' AND lv_exists = abap_true.
      ev_subrc = 8.
      ev_message = |{ lv_objtype } { ls_in-name } already exists. CREATE does not overwrite.|.
      RETURN.
    ENDIF.
*   data elements, tables, structures, views, table types and classes
*   share one namespace
    IF ls_in-op = 'CREATE' AND lv_objtype <> 'DOMA'.
      SELECT rollname FROM dd04l INTO lv_found UP TO 1 ROWS
        WHERE rollname = lv_name ORDER BY PRIMARY KEY.
      ENDSELECT.
      IF sy-subrc <> 0.
        SELECT tabname FROM dd02l INTO lv_found UP TO 1 ROWS
          WHERE tabname = lv_name ORDER BY PRIMARY KEY.
        ENDSELECT.
      ENDIF.
      IF sy-subrc <> 0.
        SELECT typename FROM dd40l INTO lv_found UP TO 1 ROWS
          WHERE typename = lv_name ORDER BY PRIMARY KEY.
        ENDSELECT.
      ENDIF.
      IF sy-subrc <> 0.
        SELECT viewname FROM dd25l INTO lv_found UP TO 1 ROWS
          WHERE viewname = lv_name ORDER BY PRIMARY KEY.
        ENDSELECT.
      ENDIF.
      IF sy-subrc <> 0.
        SELECT clsname FROM seoclass INTO lv_found UP TO 1 ROWS
          WHERE clsname = lv_name ORDER BY PRIMARY KEY.
        ENDSELECT.
      ENDIF.
      IF sy-subrc = 0.
        ev_subrc = 8.
        ev_message = |The name { ls_in-name } is already used by another type|.
        RETURN.
      ENDIF.
    ENDIF.
    IF ls_in-op <> 'CREATE' AND lv_exists = abap_false.
      ev_subrc = 4.
      IF ls_in-fm = 'ACTIVATE'.
        ev_subrc = 8.
      ENDIF.
      ev_message = |{ lv_objtype } { ls_in-name } not found|.
      RETURN.
    ENDIF.
    IF ls_in-op = 'DELETE' AND ls_in-expect IS NOT INITIAL
       AND lv_tabclass <> ls_in-expect.
      ev_subrc = 8.
      ev_message = |{ ls_in-name } has table class { lv_tabclass }, expected { ls_in-expect }|.
      RETURN.
    ENDIF.
  ENDIF.

  lv_payload = ls_in-payload_json.

  TRY.
      IF ls_in-op = 'UPDATE'.
        IF lv_devclass IS INITIAL.
          ev_subrc = 8.
          ev_message = |{ ls_in-name } has no package entry (TADIR)|.
          RETURN.
        ENDIF.
*       $TMP: no package, so the FM leaves TADIR author / language alone
        IF lv_devclass = '$TMP'.
          CLEAR ls_in-devclass.
        ELSE.
          ls_in-devclass = lv_devclass.
        ENDIF.
        IF lv_devclass(1) <> '$' AND ls_in-transport IS INITIAL.
          ev_subrc = 8.
          ev_message = |{ ls_in-name } is transportable: pass a transport request|.
          RETURN.
        ENDIF.
        IF lv_masterl IS INITIAL.
          lv_masterl = sy-langu.
        ENDIF.

*       current definition (newest version), then the sent fields on top
        IF ls_in-fm = 'DOMA'.
          CALL FUNCTION 'DDIF_DOMA_GET'
            EXPORTING
              name          = lv_name
              state         = 'M'
              langu         = lv_masterl
            IMPORTING
              gotstate      = lv_state
              dd01v_wa      = ls_doma-dd01v
            TABLES
              dd07v_tab     = ls_doma-dd07v
            EXCEPTIONS
              illegal_input = 1
              OTHERS        = 2.
          IF sy-subrc <> 0 OR lv_state IS INITIAL.
            ev_subrc = 8.
            ev_message = |Domain { ls_in-name } could not be read, nothing changed|.
            RETURN.
          ENDIF.
          ls_dd01v = ls_doma-dd01v.
          IF ls_in-replace_values <> 'X' AND lv_payload CS '"dd07v"'.
            ev_subrc = 8.
            ev_message = 'DDIC: fixed values sent without replace_values, nothing changed'.
            RETURN.
          ENDIF.
          IF ls_in-replace_values = 'X'.
*           replacing fixed values would drop ranges / appended values
            LOOP AT ls_doma-dd07v INTO ls_dd07v.
              IF ls_dd07v-domvalue_h IS NOT INITIAL OR ls_dd07v-appval IS NOT INITIAL.
                ev_subrc = 8.
                ev_message = 'Domain has value ranges or appended values: change them in SE11'.
                RETURN.
              ENDIF.
            ENDLOOP.
            CLEAR ls_doma-dd07v.
          ENDIF.
          /ui2/cl_json=>deserialize( EXPORTING json = lv_payload CHANGING data = ls_doma ).
          ASSIGN ls_dd01v TO <ls_old>.
          ASSIGN ls_doma-dd01v TO <ls_new>.
        ELSE.
          CALL FUNCTION 'DDIF_DTEL_GET'
            EXPORTING
              name          = lv_name
              state         = 'M'
              langu         = lv_masterl
            IMPORTING
              gotstate      = lv_state
              dd04v_wa      = ls_dtel-dd04v
            EXCEPTIONS
              illegal_input = 1
              OTHERS        = 2.
          IF sy-subrc <> 0 OR lv_state IS INITIAL.
            ev_subrc = 8.
            ev_message = |Data element { ls_in-name } could not be read, nothing changed|.
            RETURN.
          ENDIF.
          ls_dd04v = ls_dtel-dd04v.
          /ui2/cl_json=>deserialize( EXPORTING json = lv_payload CHANGING data = ls_dtel ).
          ASSIGN ls_dd04v TO <ls_old>.
          ASSIGN ls_dtel-dd04v TO <ls_new>.
        ENDIF.

*       nothing the caller did not name may become empty
        lo_struct ?= cl_abap_typedescr=>describe_by_data( <ls_old> ).
        LOOP AT lo_struct->components INTO ls_comp.
          ASSIGN COMPONENT ls_comp-name OF STRUCTURE <ls_old> TO <old>.
          ASSIGN COMPONENT ls_comp-name OF STRUCTURE <ls_new> TO <new>.
          lv_key = |"{ ls_comp-name }"|.
          IF <old> IS NOT INITIAL AND <new> IS INITIAL AND lv_payload NS lv_key.
            lv_lost = |{ lv_lost } { ls_comp-name }|.
          ENDIF.
        ENDLOOP.
        IF lv_lost IS NOT INITIAL.
          ev_subrc = 8.
          ev_message = |Update refused, these attributes would be lost:{ lv_lost }|.
          RETURN.
        ENDIF.

        IF ls_in-fm = 'DOMA'.
          lv_payload = /ui2/cl_json=>serialize( data = ls_doma ).
        ELSE.
          IF ls_dtel-dd04v-domname IS NOT INITIAL
             AND ls_dtel-dd04v-domname <> ls_dd04v-domname.
*           taken over from the new domain at activation
            CLEAR: ls_dtel-dd04v-datatype, ls_dtel-dd04v-leng,
                   ls_dtel-dd04v-decimals, ls_dtel-dd04v-outputlen,
                   ls_dtel-dd04v-lowercase, ls_dtel-dd04v-signflag,
                   ls_dtel-dd04v-convexit, ls_dtel-dd04v-valexi,
                   ls_dtel-dd04v-entitytab.
          ELSEIF ls_dtel-dd04v-domname IS INITIAL
             AND ls_dd04v-domname IS NOT INITIAL.
*           domain to built-in type: drop what came from the old domain
            CLEAR: ls_dtel-dd04v-entitytab, ls_dtel-dd04v-valexi,
                   ls_dtel-dd04v-convexit, ls_dtel-dd04v-lowercase,
                   ls_dtel-dd04v-signflag.
          ENDIF.
          lv_payload = /ui2/cl_json=>serialize( data = ls_dtel ).
        ENDIF.
      ENDIF.

      CASE ls_in-fm.
        WHEN 'TABL'.
          CALL FUNCTION 'ZMCP_ADT_DDIC_TABL'
            EXPORTING iv_action       = ls_in-op
                      iv_name         = ls_in-name
                      iv_devclass     = ls_in-devclass
                      iv_transport    = ls_in-transport
                      iv_payload_json = lv_payload
            IMPORTING ev_subrc        = ev_subrc
                      ev_message      = ev_message
                      ev_result       = ev_result.
        WHEN 'DTEL'.
          CALL FUNCTION 'ZMCP_ADT_DDIC_DTEL'
            EXPORTING iv_action       = ls_in-op
                      iv_name         = ls_in-name
                      iv_devclass     = ls_in-devclass
                      iv_transport    = ls_in-transport
                      iv_payload_json = lv_payload
            IMPORTING ev_subrc        = ev_subrc
                      ev_message      = ev_message
                      ev_result       = ev_result.
        WHEN 'DOMA'.
          CALL FUNCTION 'ZMCP_ADT_DDIC_DOMA'
            EXPORTING iv_action       = ls_in-op
                      iv_name         = ls_in-name
                      iv_devclass     = ls_in-devclass
                      iv_transport    = ls_in-transport
                      iv_payload_json = lv_payload
            IMPORTING ev_subrc        = ev_subrc
                      ev_message      = ev_message
                      ev_result       = ev_result.
        WHEN 'TTYP'.
          CALL FUNCTION 'ZMCP_ADT_DDIC_TTYP'
            EXPORTING iv_action       = ls_in-op
                      iv_name         = ls_in-name
                      iv_devclass     = ls_in-devclass
                      iv_transport    = ls_in-transport
                      iv_payload_json = lv_payload
            IMPORTING ev_subrc        = ev_subrc
                      ev_message      = ev_message
                      ev_result       = ev_result.
        WHEN 'ACTIVATE'.
          CALL FUNCTION 'ZMCP_ADT_DDIC_ACTIVATE'
            EXPORTING iv_type    = ls_in-type
                      iv_name    = ls_in-name
            IMPORTING ev_subrc   = ev_subrc
                      ev_message = ev_message
                      ev_result  = ev_result.
        WHEN 'TABL_READ'.
          CALL FUNCTION 'ZMCP_ADT_DDIC_TABL_READ'
            EXPORTING iv_name    = ls_in-name
                      iv_version = ls_in-version
            IMPORTING ev_subrc   = ev_subrc
                      ev_message = ev_message
                      ev_result  = ev_result.
        WHEN 'DTEL_READ'.
          CALL FUNCTION 'ZMCP_ADT_DDIC_DTEL_READ'
            EXPORTING iv_name    = ls_in-name
                      iv_version = ls_in-version
            IMPORTING ev_subrc   = ev_subrc
                      ev_message = ev_message
                      ev_result  = ev_result.
        WHEN 'DOMA_READ'.
          CALL FUNCTION 'ZMCP_ADT_DDIC_DOMA_READ'
            EXPORTING iv_name    = ls_in-name
                      iv_version = ls_in-version
            IMPORTING ev_subrc   = ev_subrc
                      ev_message = ev_message
                      ev_result  = ev_result.
        WHEN 'BADI'.
*         only '-' switches a flag off: an empty one keeps the default 'X'
          lv_flag_cus = lv_flag_act = lv_flag_met = 'X'.
          IF ls_in-customer_only = '-'.
            CLEAR lv_flag_cus.
          ENDIF.
          IF ls_in-active_only = '-'.
            CLEAR lv_flag_act.
          ENDIF.
          IF ls_in-include_methods = '-'.
            CLEAR lv_flag_met.
          ENDIF.
          CALL FUNCTION 'ZMCP_ADT_DDIC_BADI'
            EXPORTING iv_badi_definition = ls_in-name
                      iv_customer_only   = lv_flag_cus
                      iv_active_only     = lv_flag_act
                      iv_include_methods = lv_flag_met
            IMPORTING ev_subrc           = ev_subrc
                      ev_message         = ev_message
                      ev_result          = ev_result.
      ENDCASE.
    CATCH cx_root INTO lx_root.
      ev_subrc = 8.
      ev_message = |DDIC { ls_in-fm }: { lx_root->get_text( ) }|.
  ENDTRY.
ENDFUNCTION.
