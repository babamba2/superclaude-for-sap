FUNCTION zmcp_adt_source
  IMPORTING
    VALUE(iv_action) TYPE string
    VALUE(iv_params) TYPE string
  EXPORTING
    VALUE(ev_subrc) TYPE i
    VALUE(ev_message) TYPE string
    VALUE(ev_result) TYPE string.

* ZMCP_ADT_SOURCE - source access for the OData source backend. Reads only,
* except actions DDIC (ZMCP_ADT_DDIC_ROUTE, S/4HANA) and WRITE
* (ZMCP_ADT_SOURCE_WRITE) and WRITE_CDS
* (ZMCP_ADT_SOURCE_WRITE_CDS, S/4HANA), which forward.
* Actions: READ (PROG / INCL / FUNC), SEARCH (PROG / INCL / FUNC / FUGR),
*          INCLUDES (PROG / FUGR), GROUP (function group header).
*          READ also CLAS / INTF (global source). SCREENS (dynpro numbers),
*          TRANSPORT / TRANSPORTS (CTS), TRANSACTION (TSTC / TSTCP rows).
*          READ also DDLS / DDLX / SRVD (DDL source tables, read
*          dynamically) and CCIMP (local classes of a global class, e.g. a
*          behavior implementation). SEARCH also DDLS / DDLX / BDEF / SRVD /
*          SRVB (TADIR). Behavior definitions and service bindings are not
*          readable here.
* ev_subrc: 0 ok, 4 not found, 8 error or no authorization.
* Install for development systems only. ABAP 7.40.

  TYPES: BEGIN OF ty_hit,
           name        TYPE string,
           type        TYPE string,
           package     TYPE string,
           description TYPE string,
         END OF ty_hit.
  DATA: BEGIN OF ls_in,
          action  TYPE string,
          type    TYPE string,
          name    TYPE string,
          version TYPE string,
          pattern TYPE string,
          max     TYPE i,
          names   TYPE STANDARD TABLE OF string WITH DEFAULT KEY,
          user    TYPE string,
          modifiable TYPE abap_bool,
        END OF ls_in.
  DATA: BEGIN OF ls_read,
          name           TYPE string,
          type           TYPE string,
          version        TYPE string,
          function_group TYPE string,
          source         TYPE string,
        END OF ls_read.
  DATA: BEGIN OF ls_search,
          results   TYPE STANDARD TABLE OF ty_hit WITH DEFAULT KEY,
          truncated TYPE abap_bool,
        END OF ls_search.
  DATA: lv_action   TYPE string,
        lv_name     TYPE trdir-name,
        lv_subc     TYPE trdir-subc,
        lv_func     TYPE tfdir-funcname,
        lv_pname    TYPE tfdir-pname,
        lv_number   TYPE tfdir-include,
        lv_group    TYPE trdir-name,
        lv_devclass TYPE tadir-devclass,
        lv_objtype  TYPE c LENGTH 4,
        lv_objname  TYPE c LENGTH 40,
        lv_like     TYPE c LENGTH 80,
        lv_max      TYPE i,
        lv_limit    TYPE i,
        ls_hit      TYPE ty_hit,
        lt_source   TYPE STANDARD TABLE OF string WITH DEFAULT KEY.
  DATA: BEGIN OF ls_incl,
          name     TYPE string,
          type     TYPE string,
          includes TYPE STANDARD TABLE OF string WITH DEFAULT KEY,
        END OF ls_incl.
  DATA: BEGIN OF ls_group,
          name        TYPE string,
          description TYPE string,
          package     TYPE string,
        END OF ls_group.
  DATA: lt_include TYPE STANDARD TABLE OF d010inc-include,
        lv_include TYPE d010inc-include,
        lv_program TYPE sy-repid,
        lv_area    TYPE tlibt-area.
  TYPES: BEGIN OF ty_row,
           name     TYPE c LENGTH 40,
           devclass TYPE tadir-devclass,
         END OF ty_row.
  DATA: lt_rows TYPE STANDARD TABLE OF ty_row,
        ls_row  TYPE ty_row.

  DATA: lv_class   TYPE seoclass-clsname,
        lv_clstype TYPE seoclass-clstype,
        lv_len     TYPE i,
        lv_missing TYPE abap_bool,
        lo_factory TYPE REF TO object,
        lo_source  TYPE REF TO object,
        lx_root    TYPE REF TO cx_root.

* SCREENS
  DATA: BEGIN OF ls_screens,
          screens   TYPE STANDARD TABLE OF string WITH DEFAULT KEY,
          truncated TYPE abap_bool,
        END OF ls_screens.
  DATA: lt_dnum TYPE STANDARD TABLE OF d020s-dnum,
        lv_dnum TYPE d020s-dnum.

* TRANSACTION
  TYPES: BEGIN OF ty_tstc,
           tcode TYPE string,
           pgmna TYPE string,
           dypno TYPE string,
         END OF ty_tstc.
  TYPES: BEGIN OF ty_tstcp,
           tcode TYPE string,
           param TYPE string,
         END OF ty_tstcp.
  DATA: BEGIN OF ls_tcodes,
          tstc  TYPE STANDARD TABLE OF ty_tstc WITH DEFAULT KEY,
          tstcp TYPE STANDARD TABLE OF ty_tstcp WITH DEFAULT KEY,
        END OF ls_tcodes.
  DATA: lv_input TYPE string,
        lv_tcode TYPE tstc-tcode,
        lv_pgmna TYPE tstc-pgmna,
        lv_dypno TYPE tstc-dypno,
        lv_param TYPE tstcp-param,
        ls_tstc  TYPE ty_tstc,
        ls_tstcp TYPE ty_tstcp.

* TRANSPORT / TRANSPORTS
  TYPES: BEGIN OF ty_header,
           trkorr     TYPE string,
           trfunction TYPE string,
           trstatus   TYPE string,
           tarsystem  TYPE string,
           as4user    TYPE string,
           as4date    TYPE string,
           as4time    TYPE string,
           strkorr    TYPE string,
           as4text    TYPE string,
         END OF ty_header.
  TYPES: BEGIN OF ty_object,
           trkorr   TYPE string,
           as4pos   TYPE string,
           pgmid    TYPE string,
           object   TYPE string,
           lockflag TYPE string,
           obj_name TYPE string,
         END OF ty_object.
  DATA: BEGIN OF ls_cts,
          headers   TYPE STANDARD TABLE OF ty_header WITH DEFAULT KEY,
          objects   TYPE STANDARD TABLE OF ty_object WITH DEFAULT KEY,
          truncated TYPE abap_bool,
        END OF ls_cts.
  DATA: ls_header TYPE ty_header,
        ls_object TYPE ty_object,
        ls_e070   TYPE e070,
        lt_e070   TYPE STANDARD TABLE OF e070,
        ls_task   TYPE e070,
        lt_tasks  TYPE STANDARD TABLE OF e070,
        ls_e071   TYPE e071,
        lt_e071   TYPE STANDARD TABLE OF e071,
        lv_trkorr TYPE e070-trkorr,
        lv_user   TYPE e070-as4user,
        lv_text   TYPE e07t-as4text,
        lv_rest   TYPE i.
  DATA: lr_status TYPE RANGE OF e070-trstatus,
        ls_status LIKE LINE OF lr_status.

  DATA: BEGIN OF ls_ddic,
          subrc   TYPE i,
          message TYPE string,
          result  TYPE string,
        END OF ls_ddic.

* DDL based sources (CDS, metadata extension, service definition)
  DATA: lv_ddl_tab   TYPE c LENGTH 30,
        lv_ddl_key   TYPE c LENGTH 30,
        lv_ddl_where TYPE string,
        lv_ddl_ver   TYPE c LENGTH 30,
        lv_ddl_src   TYPE string.
* TADIR search of the CDS / RAP object types
  TYPES: BEGIN OF ty_cds,
           object   TYPE tadir-object,
           obj_name TYPE tadir-obj_name,
           devclass TYPE tadir-devclass,
         END OF ty_cds.
  DATA: lt_cds     TYPE STANDARD TABLE OF ty_cds,
        ls_cds     TYPE ty_cds,
        lr_cdstype TYPE RANGE OF tadir-object,
        ls_cdstype LIKE LINE OF lr_cdstype.

  CLEAR: ev_subrc, ev_message, ev_result.
  /ui2/cl_json=>deserialize( EXPORTING json = iv_params CHANGING data = ls_in ).
  TRANSLATE: ls_in-type TO UPPER CASE, ls_in-name TO UPPER CASE,
             ls_in-version TO UPPER CASE, ls_in-pattern TO UPPER CASE,
             ls_in-user TO UPPER CASE.

  lv_action = iv_action.
  IF lv_action IS INITIAL.
    lv_action = ls_in-action.
  ENDIF.
  TRANSLATE lv_action TO UPPER CASE.

  CASE lv_action.
    WHEN 'READ'.
      IF ls_in-name IS INITIAL OR strlen( ls_in-name ) > 40.
        ev_subrc = 8.
        ev_message = 'READ: name is missing or too long'.
        RETURN.
      ENDIF.
      CASE ls_in-type.
        WHEN 'PROG' OR 'INCL'.
          lv_name = ls_in-name.
          SELECT SINGLE subc FROM trdir INTO lv_subc WHERE name = lv_name.
          IF sy-subrc <> 0
             OR ( ls_in-type = 'INCL' AND lv_subc <> 'I' )
             OR ( ls_in-type = 'PROG' AND lv_subc = 'I' ).
            ev_subrc = 4.
            ev_message = |{ ls_in-type } { ls_in-name } not found|.
            RETURN.
          ENDIF.
          lv_objtype = 'PROG'.
          lv_objname = lv_name.
          SELECT SINGLE devclass FROM tadir INTO lv_devclass
            WHERE pgmid = 'R3TR' AND object = 'PROG' AND obj_name = lv_objname.
        WHEN 'FUNC'.
          IF strlen( ls_in-name ) > 30.
            ev_subrc = 4.
            ev_message = |FUNC { ls_in-name } not found|.
            RETURN.
          ENDIF.
          lv_func = ls_in-name.
          SELECT SINGLE pname include FROM tfdir INTO (lv_pname, lv_number)
            WHERE funcname = lv_func.
          IF sy-subrc <> 0.
            ev_subrc = 4.
            ev_message = |FUNC { ls_in-name } not found|.
            RETURN.
          ENDIF.
*         SAPL<group> -> L<group>U<nn>, with or without a namespace
          lv_name = lv_pname.
          REPLACE FIRST OCCURRENCE OF 'SAPL' IN lv_name WITH 'L'.
          CONCATENATE lv_name 'U' lv_number INTO lv_name.
          lv_group = lv_pname.
          REPLACE FIRST OCCURRENCE OF 'SAPL' IN lv_group WITH ''.
          ls_read-function_group = lv_group.
          lv_objtype = 'FUGR'.
          lv_objname = lv_group.
          SELECT SINGLE devclass FROM tadir INTO lv_devclass
            WHERE pgmid = 'R3TR' AND object = 'FUGR' AND obj_name = lv_objname.
        WHEN 'CLAS' OR 'INTF'.
          IF strlen( ls_in-name ) > 30.
            ev_subrc = 4.
            ev_message = |{ ls_in-type } { ls_in-name } not found|.
            RETURN.
          ENDIF.
          lv_class = ls_in-name.
          SELECT SINGLE clstype FROM seoclass INTO lv_clstype
            WHERE clsname = lv_class.
          IF sy-subrc <> 0
             OR ( ls_in-type = 'CLAS' AND lv_clstype <> '0' )
             OR ( ls_in-type = 'INTF' AND lv_clstype <> '1' ).
            ev_subrc = 4.
            ev_message = |{ ls_in-type } { ls_in-name } not found|.
            RETURN.
          ENDIF.
*         source include of the pool: name padded with '=' to 30, CS / IU
          lv_name = '=============================='.
          lv_len = strlen( ls_in-name ).
          lv_name(lv_len) = ls_in-name.
          IF ls_in-type = 'CLAS'.
            lv_name+30 = 'CS'.
          ELSE.
            lv_name+30 = 'IU'.
          ENDIF.
          lv_objtype = ls_in-type.
          lv_objname = ls_in-name.
          SELECT SINGLE devclass FROM tadir INTO lv_devclass
            WHERE pgmid = 'R3TR' AND object = lv_objtype AND obj_name = lv_objname.
        WHEN 'CCIMP'.
          IF strlen( ls_in-name ) > 30.
            ev_subrc = 4.
            ev_message = |CLAS { ls_in-name } not found|.
            RETURN.
          ENDIF.
          lv_class = ls_in-name.
          SELECT SINGLE clstype FROM seoclass INTO lv_clstype
            WHERE clsname = lv_class.
          IF sy-subrc <> 0 OR lv_clstype <> '0'.
            ev_subrc = 4.
            ev_message = |CLAS { ls_in-name } not found|.
            RETURN.
          ENDIF.
          lv_name = '=============================='.
          lv_len = strlen( ls_in-name ).
          lv_name(lv_len) = ls_in-name.
          lv_name+30 = 'CCIMP'.
          lv_objtype = 'CLAS'.
          lv_objname = ls_in-name.
          SELECT SINGLE devclass FROM tadir INTO lv_devclass
            WHERE pgmid = 'R3TR' AND object = lv_objtype AND obj_name = lv_objname.
        WHEN 'DDLS' OR 'DDLX' OR 'SRVD'.
*         the name goes into a dynamic condition: repository characters only
          IF NOT ls_in-name CO 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_/ '.
            ev_subrc = 4.
            ev_message = |{ ls_in-type } { ls_in-name } not found|.
            RETURN.
          ENDIF.
          lv_objtype = ls_in-type.
          lv_objname = ls_in-name.
          SELECT SINGLE devclass FROM tadir INTO lv_devclass
            WHERE pgmid = 'R3TR' AND object = lv_objtype AND obj_name = lv_objname.
          IF sy-subrc <> 0.
            ev_subrc = 4.
            ev_message = |{ ls_in-type } { ls_in-name } not found|.
            RETURN.
          ENDIF.
        WHEN OTHERS.
          ev_subrc = 8.
          ev_message = |READ: unsupported type { ls_in-type }|.
          RETURN.
      ENDCASE.

      AUTHORITY-CHECK OBJECT 'S_DEVELOP'
        ID 'DEVCLASS' FIELD lv_devclass
        ID 'OBJTYPE' FIELD lv_objtype
        ID 'OBJNAME' FIELD lv_objname
        ID 'P_GROUP' DUMMY
        ID 'ACTVT' FIELD '03'.
      IF sy-subrc <> 0.
        ev_subrc = 8.
        ev_message = |No display authorization (S_DEVELOP) for { ls_in-name }|.
        RETURN.
      ENDIF.

      IF ls_in-type = 'DDLS' OR ls_in-type = 'DDLX' OR ls_in-type = 'SRVD'.
*       dynamic: DDLXSRC_SRC / SRVDSRC_SRC do not exist on every release
        CASE ls_in-type.
          WHEN 'DDLS'.
            lv_ddl_tab = 'DDDDLSRC'.
            lv_ddl_key = 'DDLNAME'.
            lv_ddl_ver = 'AS4LOCAL'.
          WHEN 'DDLX'.
            lv_ddl_tab = 'DDLXSRC_SRC'.
            lv_ddl_key = 'DDLXNAME'.
            lv_ddl_ver = 'VERSION'.
          WHEN 'SRVD'.
            lv_ddl_tab = 'SRVDSRC_SRC'.
            lv_ddl_key = 'SRVDNAME'.
            lv_ddl_ver = 'VERSION'.
        ENDCASE.
        ls_read-version = 'A'.
        TRY.
            IF ls_in-version = 'I'.
              CONCATENATE lv_ddl_key ' = ''' ls_in-name ''' AND ' lv_ddl_ver ' <> ''A'''
                INTO lv_ddl_where RESPECTING BLANKS.
              SELECT SINGLE source FROM (lv_ddl_tab) INTO lv_ddl_src
                WHERE (lv_ddl_where).
              IF sy-subrc = 0.
                ls_read-version = 'I'.
              ENDIF.
            ENDIF.
            IF ls_read-version = 'A'.
              CONCATENATE lv_ddl_key ' = ''' ls_in-name ''' AND ' lv_ddl_ver ' = ''A'''
                INTO lv_ddl_where RESPECTING BLANKS.
              SELECT SINGLE source FROM (lv_ddl_tab) INTO lv_ddl_src
                WHERE (lv_ddl_where).
              IF sy-subrc <> 0.
                ev_subrc = 4.
                ev_message = |{ ls_in-name } has no active source|.
                RETURN.
              ENDIF.
            ENDIF.
          CATCH cx_sy_dynamic_osql_error INTO lx_root.
            ev_subrc = 8.
            ev_message = |{ ls_in-type } source is not readable on this system: { lx_root->get_text( ) }|.
            RETURN.
        ENDTRY.
        REPLACE ALL OCCURRENCES OF cl_abap_char_utilities=>cr_lf
          IN lv_ddl_src WITH cl_abap_char_utilities=>newline.
        ls_read-name = ls_in-name.
        ls_read-type = ls_in-type.
        ls_read-source = lv_ddl_src.
        ev_result = /ui2/cl_json=>serialize(
          data = ls_read pretty_name = /ui2/cl_json=>pretty_mode-low_case ).
        RETURN.
      ENDIF.

      ls_read-version = 'A'.
      IF ls_in-version = 'I' AND ( ls_in-type = 'CLAS' OR ls_in-type = 'INTF' ).
        ev_subrc = 8.
        ev_message = |{ ls_in-type } { ls_in-name }: only the active version can be read|.
        RETURN.
      ENDIF.
      IF ls_in-version = 'I'.
        READ REPORT lv_name INTO lt_source STATE 'I'.
        IF sy-subrc = 0.
          ls_read-version = 'I'.
        ENDIF.
      ENDIF.
      IF ls_read-version = 'A'.
        IF ls_in-type = 'CLAS' OR ls_in-type = 'INTF'.
*         the source ADT delivers as source/main; dynamic, errors are caught
          CLEAR lt_source.
          TRY.
              CALL METHOD ('CL_OO_FACTORY')=>('CREATE_INSTANCE')
                RECEIVING
                  result = lo_factory.
              CALL METHOD lo_factory->('CREATE_CLIF_SOURCE')
                EXPORTING
                  clif_name = lv_class
                RECEIVING
                  result    = lo_source.
              CALL METHOD lo_source->('IF_OO_CLIF_SOURCE~GET_SOURCE')
                IMPORTING
                  source = lt_source.
            CATCH cx_root INTO lx_root.
              ev_subrc = 8.
              ev_message = |{ ls_in-name }: { lx_root->get_text( ) }|.
              RETURN.
          ENDTRY.
          IF lt_source IS INITIAL.
            lv_missing = abap_true.
          ENDIF.
        ELSE.
          READ REPORT lv_name INTO lt_source STATE 'A'.
          IF sy-subrc <> 0.
            lv_missing = abap_true.
          ENDIF.
        ENDIF.
        IF lv_missing = abap_true.
          ev_subrc = 4.
          ev_message = |{ ls_in-name } has no active source|.
          RETURN.
        ENDIF.
      ENDIF.
      ls_read-name = ls_in-name.
      ls_read-type = ls_in-type.
      CONCATENATE LINES OF lt_source INTO ls_read-source
        SEPARATED BY cl_abap_char_utilities=>newline.
      ev_result = /ui2/cl_json=>serialize(
        data = ls_read pretty_name = /ui2/cl_json=>pretty_mode-low_case ).

    WHEN 'INCLUDES' OR 'GROUP'.
      IF ls_in-name IS INITIAL OR strlen( ls_in-name ) > 30.
        ev_subrc = 8.
        ev_message = |{ lv_action }: name is missing or too long|.
        RETURN.
      ENDIF.
      IF lv_action = 'INCLUDES' AND ls_in-type <> 'PROG' AND ls_in-type <> 'FUGR'.
        ev_subrc = 8.
        ev_message = |INCLUDES: unsupported type { ls_in-type }|.
        RETURN.
      ENDIF.
      IF lv_action = 'GROUP' OR ls_in-type = 'FUGR'.
        lv_objtype = 'FUGR'.
      ELSE.
        lv_objtype = 'PROG'.
      ENDIF.
      lv_objname = ls_in-name.
      SELECT SINGLE devclass FROM tadir INTO lv_devclass
        WHERE pgmid = 'R3TR' AND object = lv_objtype AND obj_name = lv_objname.
      IF sy-subrc <> 0 AND lv_objtype = 'FUGR'.
        ev_subrc = 4.
        ev_message = |FUGR { ls_in-name } not found|.
        RETURN.
      ENDIF.
      AUTHORITY-CHECK OBJECT 'S_DEVELOP'
        ID 'DEVCLASS' FIELD lv_devclass
        ID 'OBJTYPE' FIELD lv_objtype
        ID 'OBJNAME' FIELD lv_objname
        ID 'P_GROUP' DUMMY
        ID 'ACTVT' FIELD '03'.
      IF sy-subrc <> 0.
        ev_subrc = 8.
        ev_message = |No display authorization (S_DEVELOP) for { ls_in-name }|.
        RETURN.
      ENDIF.

      IF lv_action = 'GROUP'.
        ls_group-name = ls_in-name.
        ls_group-package = lv_devclass.
        lv_area = ls_in-name.
        SELECT SINGLE areat FROM tlibt INTO ls_group-description
          WHERE spras = sy-langu AND area = lv_area.
        ev_result = /ui2/cl_json=>serialize(
          data = ls_group pretty_name = /ui2/cl_json=>pretty_mode-low_case ).
        RETURN.
      ENDIF.

*     main program of a function group is SAPL<group>, /NS/SAPL<group>
      IF ls_in-type = 'FUGR'.
        IF ls_in-name(1) = '/'.
          lv_program = ls_in-name.
          REPLACE REGEX '^(/[^/]+/)' IN lv_program WITH '$1SAPL'.
        ELSE.
          CONCATENATE 'SAPL' ls_in-name INTO lv_program.
        ENDIF.
      ELSE.
        lv_program = ls_in-name.
      ENDIF.
      CALL FUNCTION 'RS_GET_ALL_INCLUDES'
        EXPORTING
          program      = lv_program
        TABLES
          includetab   = lt_include
        EXCEPTIONS
          not_existent = 1
          no_program   = 2
          OTHERS       = 3.
      IF sy-subrc <> 0.
        ev_subrc = 4.
        ev_message = |{ ls_in-type } { ls_in-name } not found|.
        RETURN.
      ENDIF.
      ls_incl-name = ls_in-name.
      ls_incl-type = ls_in-type.
      LOOP AT lt_include INTO lv_include.
        APPEND lv_include TO ls_incl-includes.
      ENDLOOP.
      ev_result = /ui2/cl_json=>serialize(
        data = ls_incl pretty_name = /ui2/cl_json=>pretty_mode-low_case ).

    WHEN 'SCREENS'.
      IF ls_in-name IS INITIAL OR strlen( ls_in-name ) > 40.
        ev_subrc = 8.
        ev_message = 'SCREENS: name is missing or too long'.
        RETURN.
      ENDIF.
      lv_name = ls_in-name.
      SELECT SINGLE subc FROM trdir INTO lv_subc WHERE name = lv_name.
      IF sy-subrc <> 0.
        ev_subrc = 4.
        ev_message = |PROG { ls_in-name } not found|.
        RETURN.
      ENDIF.
      lv_objtype = 'PROG'.
      lv_objname = lv_name.
      SELECT SINGLE devclass FROM tadir INTO lv_devclass
        WHERE pgmid = 'R3TR' AND object = 'PROG' AND obj_name = lv_objname.
      IF sy-subrc <> 0 AND ( ls_in-name CP 'SAPL*' OR ls_in-name CP '/*/SAPL*' ).
*       the main program of a function group is authorized as the group
        lv_group = ls_in-name.
        REPLACE FIRST OCCURRENCE OF 'SAPL' IN lv_group WITH ''.
        lv_objtype = 'FUGR'.
        lv_objname = lv_group.
        SELECT SINGLE devclass FROM tadir INTO lv_devclass
          WHERE pgmid = 'R3TR' AND object = 'FUGR' AND obj_name = lv_objname.
      ENDIF.
      AUTHORITY-CHECK OBJECT 'S_DEVELOP'
        ID 'DEVCLASS' FIELD lv_devclass
        ID 'OBJTYPE' FIELD lv_objtype
        ID 'OBJNAME' FIELD lv_objname
        ID 'P_GROUP' DUMMY
        ID 'ACTVT' FIELD '03'.
      IF sy-subrc <> 0.
        ev_subrc = 8.
        ev_message = |No display authorization (S_DEVELOP) for { ls_in-name }|.
        RETURN.
      ENDIF.
      SELECT dnum FROM d020s INTO TABLE lt_dnum UP TO 1001 ROWS
        WHERE prog = lv_name ORDER BY PRIMARY KEY.
      IF lines( lt_dnum ) > 1000.
        ls_screens-truncated = abap_true.
        DELETE lt_dnum FROM 1001.
      ENDIF.
      LOOP AT lt_dnum INTO lv_dnum.
        lv_input = lv_dnum.
        APPEND lv_input TO ls_screens-screens.
      ENDLOOP.
      ev_result = /ui2/cl_json=>serialize(
        data = ls_screens pretty_name = /ui2/cl_json=>pretty_mode-low_case ).

    WHEN 'TRANSACTION'.
      IF ls_in-names IS INITIAL OR lines( ls_in-names ) > 200.
        ev_subrc = 8.
        ev_message = 'TRANSACTION: give 1 to 200 transaction names'.
        RETURN.
      ENDIF.
      AUTHORITY-CHECK OBJECT 'S_DEVELOP'
        ID 'DEVCLASS' DUMMY
        ID 'OBJTYPE' FIELD 'TRAN'
        ID 'OBJNAME' DUMMY
        ID 'P_GROUP' DUMMY
        ID 'ACTVT' FIELD '03'.
      IF sy-subrc <> 0.
        ev_subrc = 8.
        ev_message = 'No display authorization (S_DEVELOP, TRAN)'.
        RETURN.
      ENDIF.
      LOOP AT ls_in-names INTO lv_input.
        TRANSLATE lv_input TO UPPER CASE.
        IF lv_input IS INITIAL OR strlen( lv_input ) > 20.
          CONTINUE.
        ENDIF.
        lv_tcode = lv_input.
        CLEAR: lv_pgmna, lv_dypno.
        SELECT SINGLE pgmna dypno FROM tstc INTO (lv_pgmna, lv_dypno)
          WHERE tcode = lv_tcode.
        IF sy-subrc <> 0.
          CONTINUE.
        ENDIF.
        CLEAR ls_tstc.
        ls_tstc-tcode = lv_tcode.
        ls_tstc-pgmna = lv_pgmna.
        ls_tstc-dypno = lv_dypno.
        APPEND ls_tstc TO ls_tcodes-tstc.
        SELECT SINGLE param FROM tstcp INTO lv_param WHERE tcode = lv_tcode.
        IF sy-subrc = 0.
          CLEAR ls_tstcp.
          ls_tstcp-tcode = lv_tcode.
          ls_tstcp-param = lv_param.
          APPEND ls_tstcp TO ls_tcodes-tstcp.
        ENDIF.
      ENDLOOP.
      ev_result = /ui2/cl_json=>serialize(
        data = ls_tcodes pretty_name = /ui2/cl_json=>pretty_mode-low_case ).

    WHEN 'TRANSPORT' OR 'TRANSPORTS'.
      AUTHORITY-CHECK OBJECT 'S_TRANSPRT'
        ID 'TTYPE' DUMMY
        ID 'ACTVT' FIELD '03'.
      IF sy-subrc <> 0.
        ev_subrc = 8.
        ev_message = 'No display authorization (S_TRANSPRT)'.
        RETURN.
      ENDIF.

      IF lv_action = 'TRANSPORT'.
        IF ls_in-name IS INITIAL OR strlen( ls_in-name ) > 20.
          ev_subrc = 8.
          ev_message = 'TRANSPORT: request number is missing or too long'.
          RETURN.
        ENDIF.
        lv_trkorr = ls_in-name.
        SELECT SINGLE * FROM e070 INTO ls_e070 WHERE trkorr = lv_trkorr.
        IF sy-subrc <> 0.
          ev_subrc = 4.
          ev_message = |Transport { ls_in-name } not found|.
          RETURN.
        ENDIF.
        SELECT * FROM e070 INTO TABLE lt_e070 UP TO 201 ROWS
          WHERE strkorr = lv_trkorr ORDER BY PRIMARY KEY.
        IF lines( lt_e070 ) > 200.
          ls_cts-truncated = abap_true.
          DELETE lt_e070 FROM 201.
        ENDIF.
        INSERT ls_e070 INTO lt_e070 INDEX 1.
      ELSE.
        IF strlen( ls_in-user ) > 12.
          ev_subrc = 8.
          ev_message = 'TRANSPORTS: user name is too long'.
          RETURN.
        ENDIF.
        lv_user = ls_in-user.
        IF lv_user IS INITIAL.
          lv_user = sy-uname.
        ENDIF.
        IF ls_in-modifiable = abap_true.
          ls_status-sign = 'I'.
          ls_status-option = 'EQ'.
          ls_status-low = 'D'.
          APPEND ls_status TO lr_status.
          ls_status-low = 'L'.
          APPEND ls_status TO lr_status.
        ENDIF.
        SELECT * FROM e070 INTO TABLE lt_e070 UP TO 501 ROWS
          WHERE as4user = lv_user AND strkorr = space
            AND trstatus IN lr_status
          ORDER BY trkorr DESCENDING.
*       requests where the user only has a task, as the ADT organizer lists
        SELECT * FROM e070 INTO TABLE lt_tasks UP TO 501 ROWS
          WHERE as4user = lv_user AND strkorr <> space
            AND trstatus IN lr_status
          ORDER BY trkorr DESCENDING.
        LOOP AT lt_tasks INTO ls_task.
          READ TABLE lt_e070 TRANSPORTING NO FIELDS WITH KEY trkorr = ls_task-strkorr.
          IF sy-subrc = 0.
            CONTINUE.
          ENDIF.
          SELECT SINGLE * FROM e070 INTO ls_e070
            WHERE trkorr = ls_task-strkorr AND trstatus IN lr_status.
          IF sy-subrc = 0.
            APPEND ls_e070 TO lt_e070.
          ENDIF.
        ENDLOOP.
        IF lines( lt_tasks ) > 500.
          ls_cts-truncated = abap_true.
        ENDIF.
        SORT lt_e070 BY trkorr DESCENDING.
        IF lines( lt_e070 ) > 500.
          ls_cts-truncated = abap_true.
          DELETE lt_e070 FROM 501.
        ENDIF.
      ENDIF.

      LOOP AT lt_e070 INTO ls_e070.
        CLEAR: ls_header, lv_text.
        MOVE-CORRESPONDING ls_e070 TO ls_header.
        SELECT SINGLE as4text FROM e07t INTO lv_text
          WHERE trkorr = ls_e070-trkorr AND langu = sy-langu.
        IF sy-subrc <> 0.
          SELECT as4text FROM e07t INTO lv_text UP TO 1 ROWS
            WHERE trkorr = ls_e070-trkorr ORDER BY PRIMARY KEY.
          ENDSELECT.
        ENDIF.
        ls_header-as4text = lv_text.
        APPEND ls_header TO ls_cts-headers.

        IF lv_action = 'TRANSPORT'.
          lv_rest = 5001 - lines( ls_cts-objects ).
          IF lv_rest <= 0.
            CONTINUE.
          ENDIF.
          SELECT * FROM e071 INTO TABLE lt_e071 UP TO lv_rest ROWS
            WHERE trkorr = ls_e070-trkorr ORDER BY PRIMARY KEY.
          LOOP AT lt_e071 INTO ls_e071.
            CLEAR ls_object.
            MOVE-CORRESPONDING ls_e071 TO ls_object.
            APPEND ls_object TO ls_cts-objects.
          ENDLOOP.
        ENDIF.
      ENDLOOP.
      IF lines( ls_cts-objects ) > 5000.
        ls_cts-truncated = abap_true.
        DELETE ls_cts-objects FROM 5001.
      ENDIF.
      ev_result = /ui2/cl_json=>serialize(
        data = ls_cts pretty_name = /ui2/cl_json=>pretty_mode-low_case ).

    WHEN 'SEARCH'.
      IF ls_in-pattern IS INITIAL OR ls_in-pattern CO '*% ' OR strlen( ls_in-pattern ) > 40.
        ev_subrc = 8.
        ev_message = 'SEARCH: give a name or a pattern with at least one character'.
        RETURN.
      ENDIF.
      IF ls_in-type IS NOT INITIAL AND ls_in-type <> 'PROG' AND ls_in-type <> 'INCL'
         AND ls_in-type <> 'FUNC' AND ls_in-type <> 'FUGR'
         AND ls_in-type <> 'DDLS' AND ls_in-type <> 'DDLX' AND ls_in-type <> 'BDEF'
         AND ls_in-type <> 'SRVD' AND ls_in-type <> 'SRVB'.
        ev_subrc = 8.
        ev_message = |SEARCH: unsupported type { ls_in-type }|.
        RETURN.
      ENDIF.
      AUTHORITY-CHECK OBJECT 'S_DEVELOP'
        ID 'DEVCLASS' DUMMY
        ID 'OBJTYPE' DUMMY
        ID 'OBJNAME' DUMMY
        ID 'P_GROUP' DUMMY
        ID 'ACTVT' FIELD '03'.
      IF sy-subrc <> 0.
        ev_subrc = 8.
        ev_message = 'No display authorization (S_DEVELOP)'.
        RETURN.
      ENDIF.

      lv_max = ls_in-max.
      IF lv_max <= 0.
        lv_max = 50.
      ELSEIF lv_max > 200.
        lv_max = 200.
      ENDIF.
      lv_limit = lv_max + 1.
      lv_like = ls_in-pattern.
      REPLACE ALL OCCURRENCES OF '#' IN lv_like WITH '##'.
      REPLACE ALL OCCURRENCES OF '%' IN lv_like WITH '#%'.
      REPLACE ALL OCCURRENCES OF '_' IN lv_like WITH '#_'.
      REPLACE ALL OCCURRENCES OF '*' IN lv_like WITH '%'.

      IF ls_in-type IS INITIAL OR ls_in-type = 'PROG' OR ls_in-type = 'INCL'.
        DATA: lt_progs TYPE STANDARD TABLE OF trdir-name,
              lv_prog  TYPE trdir-name.
        CASE ls_in-type.
          WHEN 'PROG'.
            SELECT name FROM trdir INTO TABLE lt_progs UP TO lv_limit ROWS
              WHERE name LIKE lv_like ESCAPE '#' AND subc <> 'I'
              AND name NOT LIKE '%=%' ORDER BY PRIMARY KEY.
          WHEN 'INCL'.
            SELECT name FROM trdir INTO TABLE lt_progs UP TO lv_limit ROWS
              WHERE name LIKE lv_like ESCAPE '#' AND subc = 'I'
              AND name NOT LIKE '%=%' ORDER BY PRIMARY KEY.
          WHEN OTHERS.
            SELECT name FROM trdir INTO TABLE lt_progs UP TO lv_limit ROWS
              WHERE name LIKE lv_like ESCAPE '#' AND name NOT LIKE '%=%' ORDER BY PRIMARY KEY.
        ENDCASE.
        LOOP AT lt_progs INTO lv_prog.
          CLEAR ls_hit.
          ls_hit-name = lv_prog.
          SELECT SINGLE subc FROM trdir INTO lv_subc WHERE name = lv_prog.
          IF lv_subc = 'I'.
            ls_hit-type = 'INCL'.
          ELSE.
            ls_hit-type = 'PROG'.
          ENDIF.
          lv_objname = lv_prog.
          CLEAR lv_devclass.
          SELECT SINGLE devclass FROM tadir INTO lv_devclass
            WHERE pgmid = 'R3TR' AND object = 'PROG' AND obj_name = lv_objname.
          ls_hit-package = lv_devclass.
          SELECT SINGLE text FROM trdirt INTO ls_hit-description
            WHERE name = lv_prog AND sprsl = sy-langu.
          APPEND ls_hit TO ls_search-results.
        ENDLOOP.
      ENDIF.

      IF ls_in-type IS INITIAL OR ls_in-type = 'FUNC'.
        DATA lt_funcs TYPE STANDARD TABLE OF tfdir-funcname.
        SELECT funcname FROM tfdir INTO TABLE lt_funcs UP TO lv_limit ROWS
          WHERE funcname LIKE lv_like ESCAPE '#' ORDER BY PRIMARY KEY.
        LOOP AT lt_funcs INTO lv_func.
          CLEAR: ls_hit, lv_pname, lv_devclass.
          ls_hit-name = lv_func.
          ls_hit-type = 'FUNC'.
          SELECT SINGLE pname FROM tfdir INTO lv_pname WHERE funcname = lv_func.
          lv_group = lv_pname.
          REPLACE FIRST OCCURRENCE OF 'SAPL' IN lv_group WITH ''.
          lv_objname = lv_group.
          SELECT SINGLE devclass FROM tadir INTO lv_devclass
            WHERE pgmid = 'R3TR' AND object = 'FUGR' AND obj_name = lv_objname.
          ls_hit-package = lv_devclass.
          SELECT SINGLE stext FROM tftit INTO ls_hit-description
            WHERE spras = sy-langu AND funcname = lv_func.
          APPEND ls_hit TO ls_search-results.
        ENDLOOP.
      ENDIF.

      IF ls_in-type IS INITIAL OR ls_in-type = 'FUGR'.
        SELECT obj_name devclass FROM tadir INTO TABLE lt_rows UP TO lv_limit ROWS
          WHERE pgmid = 'R3TR' AND object = 'FUGR'
            AND obj_name LIKE lv_like ESCAPE '#' ORDER BY PRIMARY KEY.
        LOOP AT lt_rows INTO ls_row.
          CLEAR ls_hit.
          ls_hit-name = ls_row-name.
          ls_hit-type = 'FUGR'.
          ls_hit-package = ls_row-devclass.
          APPEND ls_hit TO ls_search-results.
        ENDLOOP.
      ENDIF.

      IF ls_in-type IS INITIAL OR ls_in-type = 'DDLS' OR ls_in-type = 'DDLX'
         OR ls_in-type = 'BDEF' OR ls_in-type = 'SRVD' OR ls_in-type = 'SRVB'.
        ls_cdstype-sign = 'I'.
        ls_cdstype-option = 'EQ'.
        IF ls_in-type IS INITIAL.
          ls_cdstype-low = 'DDLS'.
          APPEND ls_cdstype TO lr_cdstype.
          ls_cdstype-low = 'DDLX'.
          APPEND ls_cdstype TO lr_cdstype.
          ls_cdstype-low = 'BDEF'.
          APPEND ls_cdstype TO lr_cdstype.
          ls_cdstype-low = 'SRVD'.
          APPEND ls_cdstype TO lr_cdstype.
          ls_cdstype-low = 'SRVB'.
          APPEND ls_cdstype TO lr_cdstype.
        ELSE.
          ls_cdstype-low = ls_in-type.
          APPEND ls_cdstype TO lr_cdstype.
        ENDIF.
        SELECT object obj_name devclass FROM tadir INTO TABLE lt_cds UP TO lv_limit ROWS
          WHERE pgmid = 'R3TR' AND object IN lr_cdstype
            AND obj_name LIKE lv_like ESCAPE '#' ORDER BY PRIMARY KEY.
        LOOP AT lt_cds INTO ls_cds.
          CLEAR ls_hit.
          ls_hit-name = ls_cds-obj_name.
          ls_hit-type = ls_cds-object.
          ls_hit-package = ls_cds-devclass.
          APPEND ls_hit TO ls_search-results.
        ENDLOOP.
      ENDIF.

      IF lines( ls_search-results ) > lv_max.
        ls_search-truncated = abap_true.
        lv_limit = lv_max + 1.
        DELETE ls_search-results FROM lv_limit.
      ENDIF.
      ev_result = /ui2/cl_json=>serialize(
        data = ls_search pretty_name = /ui2/cl_json=>pretty_mode-low_case ).

    WHEN 'DDIC'.
*     inner return code travels in the result: warnings are not errors
      TRY.
          CALL FUNCTION 'ZMCP_ADT_DDIC_ROUTE'
            EXPORTING
              iv_params  = iv_params
            IMPORTING
              ev_subrc   = ls_ddic-subrc
              ev_message = ls_ddic-message
              ev_result  = ls_ddic-result.
        CATCH cx_sy_dyn_call_illegal_func.
          ev_subrc = 8.
          ev_message = 'ZMCP_ADT_DDIC_ROUTE is not installed on this system'.
          RETURN.
      ENDTRY.
      ev_result = /ui2/cl_json=>serialize(
        data = ls_ddic pretty_name = /ui2/cl_json=>pretty_mode-low_case ).

    WHEN 'WRITE'.
*     saving / activating; inner return code travels in the result
      TRY.
          CALL FUNCTION 'ZMCP_ADT_SOURCE_WRITE'
            EXPORTING
              iv_params  = iv_params
            IMPORTING
              ev_subrc   = ls_ddic-subrc
              ev_message = ls_ddic-message
              ev_result  = ls_ddic-result.
        CATCH cx_sy_dyn_call_illegal_func.
          ev_subrc = 8.
          ev_message = 'ZMCP_ADT_SOURCE_WRITE is not installed on this system'.
          RETURN.
      ENDTRY.
      ev_result = /ui2/cl_json=>serialize(
        data = ls_ddic pretty_name = /ui2/cl_json=>pretty_mode-low_case ).

    WHEN 'WRITE_CDS'.
*     CDS / RAP sources (S/4HANA only); same answer shape as WRITE
      TRY.
          CALL FUNCTION 'ZMCP_ADT_SOURCE_WRITE_CDS'
            EXPORTING
              iv_params  = iv_params
            IMPORTING
              ev_subrc   = ls_ddic-subrc
              ev_message = ls_ddic-message
              ev_result  = ls_ddic-result.
        CATCH cx_sy_dyn_call_illegal_func.
          ev_subrc = 8.
          ev_message = 'ZMCP_ADT_SOURCE_WRITE_CDS is not installed (S/4HANA only)'.
          RETURN.
      ENDTRY.
      ev_result = /ui2/cl_json=>serialize(
        data = ls_ddic pretty_name = /ui2/cl_json=>pretty_mode-low_case ).

    WHEN 'WHERE_USED' OR 'DUMPS'.
      TRY.
          CALL FUNCTION 'ZMCP_ADT_SOURCE_DIAG'
            EXPORTING
              iv_params  = iv_params
            IMPORTING
              ev_subrc   = ev_subrc
              ev_message = ev_message
              ev_result  = ev_result.
        CATCH cx_sy_dyn_call_illegal_func.
          ev_subrc = 8.
          ev_message = 'ZMCP_ADT_SOURCE_DIAG is not installed on this system'.
      ENDTRY.

    WHEN OTHERS.
      ev_subrc = 8.
      ev_message = |Unknown source action: { lv_action }|.
  ENDCASE.
ENDFUNCTION.
