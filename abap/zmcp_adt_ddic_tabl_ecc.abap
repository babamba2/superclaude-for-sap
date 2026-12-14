FUNCTION zmcp_adt_ddic_tabl
  IMPORTING
    VALUE(iv_action)       TYPE string
    VALUE(iv_name)         TYPE string
    VALUE(iv_devclass)     TYPE string OPTIONAL
    VALUE(iv_transport)    TYPE string OPTIONAL
    VALUE(iv_payload_json) TYPE string OPTIONAL
  EXPORTING
    VALUE(ev_subrc)   TYPE i
    VALUE(ev_message) TYPE string
    VALUE(ev_result)  TYPE string.

* ZMCP_ADT_DDIC_TABL — ECC 7.40 DDIC table fallback (ECC-only).
* Mirrors the DOMA FM pattern:
*   RS_CORR_INSERT → DDIF_TABL_PUT → TR_RECORD_OBJ_CHANGE_TO_REQ
*   → WB_TREE_ACTUALIZE (SE80 object-tree refresh)
* See zmcp_adt_ddic_doma_ecc.abap header for details.
*
* Note: DDIF_TABL_ACTIVATE may return rc=4 (warnings) when DD03P rows
* are passed with only FIELDNAME + ROLLNAME. The table activates and
* is functionally usable; warnings typically relate to missing field
* attributes (INTTYPE/DATATYPE/LENG/DECIMALS) that are resolved from
* the referenced data element at activation time. Populate the full
* DD03P if a clean rc=0 activation is required.

  DATA: lv_name    TYPE ddobjname,
        ls_dd02v   TYPE dd02v,
        lt_dd03p   TYPE STANDARD TABLE OF dd03p WITH DEFAULT KEY,
        lv_objtype TYPE rsedd0-ddobjtype,
        lv_trkorr  TYPE e070-trkorr.

  CLEAR: ev_subrc, ev_message, ev_result.

  lv_name    = to_upper( iv_name ).
  lv_trkorr  = iv_transport.
  lv_objtype = 'TABL'.

  TRY.
      CASE iv_action.

        WHEN 'CREATE' OR 'UPDATE'.
          IF iv_payload_json IS INITIAL.
            ev_subrc   = 4.
            ev_message = 'iv_payload_json required for CREATE/UPDATE'.
            RETURN.
          ENDIF.

          IF iv_devclass IS NOT INITIAL AND iv_devclass <> '$TMP'.
            PERFORM register_corr_tabl USING lv_name iv_devclass iv_transport
                                     CHANGING ev_subrc ev_message.
            IF ev_subrc <> 0.
              RETURN.
            ENDIF.
          ELSEIF iv_devclass = '$TMP'.
            " Local object: write the TADIR entry directly. Without it the
            " object is invisible to the repository search and a later
            " delete asks for a package / request in a dialog.
            PERFORM register_local_tabl USING lv_name
                                        CHANGING ev_subrc ev_message.
            IF ev_subrc <> 0.
              RETURN.
            ENDIF.
          ENDIF.

          " dd09l (technical settings) is optional; when TABART is set it
          " is passed to DDIF_TABL_PUT so a transparent table gets its
          " data class / size category and activates with a DB table.
          DATA: BEGIN OF ls_payload_t,
                  dd02v TYPE dd02v,
                  dd03p TYPE STANDARD TABLE OF dd03p WITH DEFAULT KEY,
                  dd09l TYPE dd09l,
                END OF ls_payload_t.

          /ui2/cl_json=>deserialize(
            EXPORTING json = iv_payload_json
            CHANGING  data = ls_payload_t ).

          ls_dd02v = ls_payload_t-dd02v.
          lt_dd03p = ls_payload_t-dd03p.
          ls_dd02v-tabname = lv_name.

          LOOP AT lt_dd03p ASSIGNING FIELD-SYMBOL(<ls_fld>).
            <ls_fld>-tabname = lv_name.
          ENDLOOP.

          DATA(ls_dd09l) = ls_payload_t-dd09l.
          IF ls_dd09l-tabart IS NOT INITIAL.
            ls_dd09l-tabname  = lv_name.
            ls_dd09l-as4local = 'A'.
          ENDIF.

          CALL FUNCTION 'DDIF_TABL_PUT'
            EXPORTING
              name              = lv_name
              dd02v_wa          = ls_dd02v
              dd09l_wa          = ls_dd09l
            TABLES
              dd03p_tab         = lt_dd03p
            EXCEPTIONS
              tabl_not_found    = 1
              name_inconsistent = 2
              tabl_inconsistent = 3
              put_failure       = 4
              put_refused       = 5
              error_message     = 7     " MESSAGE E in HTTP/RFC mode → subrc, not an exception
              OTHERS            = 6.

          ev_subrc = sy-subrc.
          IF sy-subrc <> 0.
            IF sy-msgid IS NOT INITIAL.
              MESSAGE ID sy-msgid TYPE 'E' NUMBER sy-msgno
                      WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO DATA(lv_msg).
              ev_message = |DDIF_TABL_PUT failed (sy-subrc={ ev_subrc }): { sy-msgid } { sy-msgno } { lv_msg }|.
            ELSE.
              ev_message = |DDIF_TABL_PUT failed (sy-subrc={ ev_subrc })|.
            ENDIF.
            RETURN.
          ENDIF.

          IF iv_devclass IS NOT INITIAL AND iv_devclass <> '$TMP' AND iv_transport IS NOT INITIAL.
            PERFORM record_to_req_tabl USING lv_name iv_devclass iv_transport
                                     CHANGING ev_subrc ev_message.
            IF ev_subrc <> 0.
              RETURN.
            ENDIF.
          ENDIF.

          IF iv_devclass IS NOT INITIAL AND iv_devclass <> '$TMP'.
            PERFORM refresh_wb_tree_tabl USING iv_devclass.
          ENDIF.

          ev_subrc   = 0.
          ev_message = |Table { lv_name } staged inactive; call ZMCP_ADT_DDIC_ACTIVATE to activate|.
          ev_result  = |\{"saved":true,"state":"I","name":"{ lv_name }"\}|.

        WHEN 'ALTER_FIELDS'.
          PERFORM alter_fields_tabl USING lv_name iv_transport iv_payload_json
                                  CHANGING ev_subrc ev_message ev_result.

        WHEN 'DELETE'.
*         never drop data silently: no append structure (it removes columns
*         of the base table) and no table with rows in any client
          DATA: lv_class TYPE dd02l-tabclass,
                lr_row   TYPE REF TO data.
          FIELD-SYMBOLS <ls_row> TYPE any.

          SELECT tabclass FROM dd02l INTO lv_class UP TO 1 ROWS
            WHERE tabname = lv_name AND tabclass = 'APPEND'
            ORDER BY PRIMARY KEY.
          ENDSELECT.
          IF sy-subrc = 0.
            ev_subrc   = 8.
            ev_message = |{ lv_name } is an append structure: delete it in SE11|.
            RETURN.
          ENDIF.

          SELECT tabclass FROM dd02l INTO lv_class UP TO 1 ROWS
            WHERE tabname = lv_name AND as4local = 'A'
            ORDER BY PRIMARY KEY.
          ENDSELECT.
          IF sy-subrc = 0 AND ( lv_class = 'TRANSP' OR lv_class = 'CLUSTER'
                                OR lv_class = 'POOL' ).
            TRY.
                CREATE DATA lr_row TYPE (lv_name).
                ASSIGN lr_row->* TO <ls_row>.
                SELECT * INTO <ls_row> FROM (lv_name) CLIENT SPECIFIED UP TO 1 ROWS.
                ENDSELECT.
                IF sy-subrc = 0.
                  ev_subrc   = 8.
                  ev_message = |Table { lv_name } has rows: not deleted|.
                  RETURN.
                ENDIF.
              CATCH cx_root.
                ev_subrc   = 8.
                ev_message = |Rows of { lv_name } could not be checked: not deleted|.
                RETURN.
            ENDTRY.
          ENDIF.

          CALL FUNCTION 'RS_DD_DELETE_OBJ'
            EXPORTING
              no_ask               = 'X'
              objname              = lv_name
              objtype              = lv_objtype
            CHANGING
              corrnum              = lv_trkorr
            EXCEPTIONS
              not_executed         = 1
              object_not_found     = 2
              object_not_specified = 3
              permission_failure   = 4
              dialog_needed        = 5
              OTHERS               = 6.

          ev_subrc = sy-subrc.
          IF sy-subrc <> 0.
            ev_message = |RS_DD_DELETE_OBJ failed for TABL { lv_name } (sy-subrc={ sy-subrc })|.
          ELSE.
            IF iv_devclass IS NOT INITIAL AND iv_devclass <> '$TMP'.
              PERFORM refresh_wb_tree_tabl USING iv_devclass.
            ENDIF.
            ev_message = |Table { lv_name } deleted|.
            ev_result  = |\{"deleted":true,"name":"{ lv_name }"\}|.
          ENDIF.

        WHEN OTHERS.
          ev_subrc   = 4.
          ev_message = |Unknown action: { iv_action }. Use CREATE / UPDATE / ALTER_FIELDS / DELETE.|.

      ENDCASE.

    CATCH cx_root INTO DATA(lx_root).
      ev_subrc   = 8.
      ev_message = lx_root->get_text( ).
  ENDTRY.

ENDFUNCTION.


FORM register_corr_tabl
  USING iv_name      TYPE ddobjname
        iv_devclass  TYPE string
        iv_transport TYPE string
  CHANGING ev_subrc   TYPE i
           ev_message TYPE string.

  DATA: lv_object   TYPE e071-obj_name,
        lv_devclass TYPE tadir-devclass,
        lv_korrnum  TYPE e070-trkorr,
        lv_ret_dev  TYPE tadir-devclass,
        lv_ret_korr TYPE e070-trkorr,
        lv_ret_ord  TYPE e070-trkorr,
        lv_ret_auth TYPE sy-uname.

  lv_object   = iv_name.
  lv_devclass = iv_devclass.
  lv_korrnum  = iv_transport.

  TRY.
      CALL FUNCTION 'RS_CORR_INSERT'
        EXPORTING
          object                    = lv_object
          object_class              = 'TABL'
          mode                      = 'I'
          global_lock               = 'X'
          devclass                  = lv_devclass
          korrnum                   = lv_korrnum
          use_korrnum_immediatedly  = 'X'
          master_language           = sy-langu
          suppress_dialog           = 'X'
        IMPORTING
          devclass                  = lv_ret_dev
          korrnum                   = lv_ret_korr
          ordernum                  = lv_ret_ord
          author                    = lv_ret_auth
        EXCEPTIONS
          cancelled                 = 1
          permission_failure        = 2
          unknown_objectclass       = 3
          OTHERS                    = 4.

      IF sy-subrc <> 0.
        ev_subrc   = sy-subrc.
        ev_message = |RS_CORR_INSERT failed for { iv_name } (sy-subrc={ sy-subrc } msgno={ sy-msgno } { sy-msgv1 } { sy-msgv2 } { sy-msgv3 } { sy-msgv4 })|.
        RETURN.
      ENDIF.

      ev_subrc = 0.

    CATCH cx_root INTO DATA(lx_root).
      ev_subrc   = 8.
      ev_message = |RS_CORR_INSERT exception: { lx_root->get_text( ) }|.
  ENDTRY.

ENDFORM.


FORM register_local_tabl
  USING iv_name    TYPE ddobjname
  CHANGING ev_subrc   TYPE i
           ev_message TYPE string.

  DATA lv_obj_name TYPE tadir-obj_name.
  lv_obj_name = iv_name.

  CALL FUNCTION 'TR_TADIR_INTERFACE'
    EXPORTING
      wi_test_modus       = ' '
      wi_tadir_pgmid      = 'R3TR'
      wi_tadir_object     = 'TABL'
      wi_tadir_obj_name   = lv_obj_name
      wi_tadir_devclass   = '$TMP'
      wi_tadir_masterlang = sy-langu
      wi_tadir_author     = sy-uname
    EXCEPTIONS
      error_message       = 98
      OTHERS              = 99.

  IF sy-subrc <> 0.
    ev_subrc = sy-subrc.
    IF sy-msgid IS NOT INITIAL.
      MESSAGE ID sy-msgid TYPE 'E' NUMBER sy-msgno
              WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO DATA(lv_msg).
      ev_message = |TR_TADIR_INTERFACE failed for { iv_name }: { sy-msgid } { sy-msgno } { lv_msg }|.
    ELSE.
      ev_message = |TR_TADIR_INTERFACE failed for { iv_name } (sy-subrc={ ev_subrc })|.
    ENDIF.
    RETURN.
  ENDIF.
  ev_subrc = 0.

ENDFORM.


FORM record_to_req_tabl
  USING iv_name      TYPE ddobjname
        iv_devclass  TYPE string
        iv_transport TYPE string
  CHANGING ev_subrc   TYPE i
           ev_message TYPE string.

  DATA: lv_trkorr  TYPE trkorr,
        lt_objects TYPE tredt_objects,
        ls_ko200   TYPE ko200,
        lt_tadir   TYPE scts_tadir,
        lv_cnt     TYPE i.

  lv_trkorr = iv_transport.
  ls_ko200-pgmid      = 'R3TR'.
  ls_ko200-object     = 'TABL'.
  ls_ko200-obj_name   = iv_name.
  ls_ko200-author     = sy-uname.
  ls_ko200-masterlang = sy-langu.
  ls_ko200-devclass   = iv_devclass.
  ls_ko200-operation  = 'I'.
  APPEND ls_ko200 TO lt_objects.

  TRY.
      CALL FUNCTION 'TR_RECORD_OBJ_CHANGE_TO_REQ'
        EXPORTING
          iv_request = lv_trkorr
          it_objects = lt_objects
        IMPORTING
          et_tadir   = lt_tadir
        EXCEPTIONS
          cancel     = 1
          OTHERS     = 2.

      IF sy-subrc <> 0.
        ev_subrc   = sy-subrc.
        ev_message = |TR_RECORD_OBJ_CHANGE_TO_REQ failed for { iv_name } (sy-subrc={ sy-subrc } msgno={ sy-msgno } { sy-msgv1 } { sy-msgv2 } { sy-msgv3 } { sy-msgv4 })|.
        RETURN.
      ENDIF.

      lv_cnt = lines( lt_tadir ).
      ev_subrc = 0.
      ev_message = |Recorded { lv_cnt } TADIR entries for TABL { iv_name } -> { iv_transport }|.

    CATCH cx_root INTO DATA(lx_root).
      ev_subrc   = 8.
      ev_message = |TR_RECORD_OBJ_CHANGE_TO_REQ exception: { lx_root->get_text( ) }|.
  ENDTRY.

ENDFORM.


FORM refresh_wb_tree_tabl USING iv_devclass TYPE string.

  DATA: lv_tree_name TYPE string,
        lv_syntax    TYPE flag.

  lv_tree_name = |EU_{ iv_devclass }|.

  TRY.
      CALL FUNCTION 'WB_TREE_ACTUALIZE'
        EXPORTING
          tree_name              = lv_tree_name
          without_crossreference = 'X'
        IMPORTING
          syntax_error           = lv_syntax.

    CATCH cx_root.                                   "#EC NO_HANDLER
  ENDTRY.

ENDFORM.


*&---------------------------------------------------------------------*
*& Form alter_fields_tabl — add / change / remove fields of a table or
*& structure
*&---------------------------------------------------------------------*
*  DDIF_TABL_PUT replaces the whole definition. So the complete current
*  definition is read, only the requested rows are touched, and after the
*  save the inactive version is compared with the old one. A difference in
*  a field nobody asked to change returns an error, so the caller does not
*  activate. A change that can lose data in a table with rows is refused
*  unless allow_data_loss = 'X'.
FORM alter_fields_tabl
  USING    iv_name      TYPE ddobjname
           iv_transport TYPE string
           iv_payload   TYPE string
  CHANGING cv_subrc     TYPE i
           cv_message   TYPE string
           cv_result    TYPE string.

* flags: 'X' on, '-' off, empty = not sent
  TYPES: BEGIN OF ty_change,
           fieldname TYPE string,
           rollname  TYPE string,
           datatype  TYPE string,
           leng      TYPE string,
           decimals  TYPE string,
           ddtext    TYPE string,
           reftable  TYPE string,
           reffield  TYPE string,
           keyflag   TYPE string,
           notnull   TYPE string,
         END OF ty_change.
  DATA: BEGIN OF ls_in,
          add             TYPE STANDARD TABLE OF dd03p WITH DEFAULT KEY,
          change          TYPE STANDARD TABLE OF ty_change WITH DEFAULT KEY,
          remove          TYPE STANDARD TABLE OF string WITH DEFAULT KEY,
          allow_data_loss TYPE string,
        END OF ls_in.
  DATA: ls_dd02v   TYPE dd02v,
        ls_dd02n   TYPE dd02v,
        ls_dd09l   TYPE dd09l,
        lt_dd03p   TYPE STANDARD TABLE OF dd03p WITH DEFAULT KEY,
        lt_dd05m   TYPE STANDARD TABLE OF dd05m WITH DEFAULT KEY,
        lt_dd08v   TYPE STANDARD TABLE OF dd08v WITH DEFAULT KEY,
        lt_dd12v   TYPE STANDARD TABLE OF dd12v WITH DEFAULT KEY,
        lt_dd17v   TYPE STANDARD TABLE OF dd17v WITH DEFAULT KEY,
        lt_dd35v   TYPE STANDARD TABLE OF dd35v WITH DEFAULT KEY,
        lt_dd36m   TYPE STANDARD TABLE OF dd36m WITH DEFAULT KEY,
        lt_old     TYPE STANDARD TABLE OF dd03p WITH DEFAULT KEY,
        lt_new     TYPE STANDARD TABLE OF dd03p WITH DEFAULT KEY,
        lt_new05   TYPE STANDARD TABLE OF dd05m WITH DEFAULT KEY,
        lt_new08   TYPE STANDARD TABLE OF dd08v WITH DEFAULT KEY,
        lt_new35   TYPE STANDARD TABLE OF dd35v WITH DEFAULT KEY,
        lt_new36   TYPE STANDARD TABLE OF dd36m WITH DEFAULT KEY,
        lt_touched TYPE STANDARD TABLE OF dd03p-fieldname WITH DEFAULT KEY,
        lt_removed TYPE STANDARD TABLE OF dd03p-fieldname WITH DEFAULT KEY,
        lt_append  TYPE STANDARD TABLE OF dd02l-tabname WITH DEFAULT KEY,
        lt_appfld  TYPE STANDARD TABLE OF dd03l-fieldname WITH DEFAULT KEY,
        lv_append  TYPE dd02l-tabname,
        lv_appfld  TYPE dd03l-fieldname,
        lt_dep     TYPE STANDARD TABLE OF dd02l-tabname WITH DEFAULT KEY,
        lt_parent  TYPE STANDARD TABLE OF dd02l-tabname WITH DEFAULT KEY,
        lv_dep     TYPE dd02l-tabname,
        lv_parent  TYPE dd02l-tabname,
        lv_class   TYPE dd02l-tabclass,
        lv_indexname TYPE dd17s-indexname,
        ls_change  TYPE ty_change,
        ls_field   TYPE dd03p,
        ls_cur     TYPE dd03p,
        ls_old     TYPE dd03p,
        ls_new     TYPE dd03p,
        ls_t000    TYPE t000,
        lv_name_f  TYPE dd03p-fieldname,
        lr_own     TYPE RANGE OF dd03p-fieldname,
        ls_own     LIKE LINE OF lr_own,
        lv_retry   TYPE string,
        lv_remove  TYPE string,
        lv_tadir   TYPE tadir-obj_name,
        lv_package TYPE tadir-devclass,
        lv_masterl TYPE tadir-masterlang,
        lv_found   TYPE ddobjname,
        lv_state   TYPE ddgotstate,
        lv_auth    TYPE c LENGTH 40,
        lv_pos     TYPE i,
        lv_index   TYPE i,
        lv_nonkey  TYPE abap_bool,
        lv_old_len TYPE i,
        lv_new_len TYPE i,
        lv_risk    TYPE string,
        lv_dev     TYPE string,
        lv_msg     TYPE string,
        lr_row     TYPE REF TO data,
        lx_alter   TYPE REF TO cx_root.
  FIELD-SYMBOLS: <ls_row> TYPE dd03p,
                 <ls_any> TYPE any,
                 <ls_map> TYPE dd36m,
                 <lv_tab> TYPE any,
                 <lv_fld> TYPE any.

  IF iv_name(1) <> 'Z' AND iv_name(1) <> 'Y'.
    cv_subrc = 8.
    cv_message = |Only Z / Y objects may be changed, not { iv_name }|.
    RETURN.
  ENDIF.
  SELECT SINGLE * FROM t000 INTO ls_t000 WHERE mandt = sy-mandt.
  IF sy-subrc <> 0 OR ls_t000-cccategory = 'P' OR ls_t000-cccoractiv = '2'
     OR ls_t000-ccnocliind = '2' OR ls_t000-ccnocliind = '3'.
    cv_subrc = 8.
    cv_message = 'DDIC writes are refused: production or locked client (SCC4)'.
    RETURN.
  ENDIF.

  TRY.
      /ui2/cl_json=>deserialize( EXPORTING json = iv_payload CHANGING data = ls_in ).
    CATCH cx_root INTO lx_alter.
      cv_subrc = 8.
      cv_message = lx_alter->get_text( ).
      RETURN.
  ENDTRY.
  IF ls_in-add IS INITIAL AND ls_in-change IS INITIAL AND ls_in-remove IS INITIAL.
    cv_subrc = 4.
    cv_message = 'ALTER_FIELDS needs a field to add, change or remove'.
    RETURN.
  ENDIF.

  lv_tadir = iv_name.
  SELECT SINGLE devclass masterlang FROM tadir INTO (lv_package, lv_masterl)
    WHERE pgmid = 'R3TR' AND object = 'TABL' AND obj_name = lv_tadir.
  IF sy-subrc <> 0 OR lv_package IS INITIAL.
    cv_subrc = 4.
    cv_message = |{ iv_name } has no package entry (TADIR), nothing changed|.
    RETURN.
  ENDIF.
  IF lv_package(1) <> '$' AND iv_transport IS INITIAL.
    cv_subrc = 8.
    cv_message = |{ iv_name } is transportable: pass a transport request|.
    RETURN.
  ENDIF.
  IF lv_masterl IS INITIAL.
    lv_masterl = sy-langu.
  ENDIF.
  lv_auth = iv_name.
  AUTHORITY-CHECK OBJECT 'S_DEVELOP'
    ID 'DEVCLASS' FIELD lv_package
    ID 'OBJTYPE' FIELD 'TABL'
    ID 'OBJNAME' FIELD lv_auth
    ID 'P_GROUP' DUMMY
    ID 'ACTVT' FIELD '02'.
  IF sy-subrc <> 0.
    cv_subrc = 8.
    cv_message = |No authorization (S_DEVELOP 02) for { iv_name }|.
    RETURN.
  ENDIF.

  SELECT tabname FROM dd02l INTO lv_found UP TO 1 ROWS
    WHERE tabname = iv_name AND as4local <> 'A' ORDER BY PRIMARY KEY.
  ENDSELECT.
  IF sy-subrc = 0.
    cv_subrc = 8.
    cv_message = |{ iv_name } has an inactive version: activate or discard it first|.
    RETURN.
  ENDIF.
  SELECT tabname FROM dd09l INTO lv_found UP TO 1 ROWS
    WHERE tabname = iv_name AND as4local <> 'A' ORDER BY PRIMARY KEY.
  ENDSELECT.
  IF sy-subrc = 0.
    cv_subrc = 8.
    cv_message = |{ iv_name } has inactive technical settings (SE13): activate or discard them first|.
    RETURN.
  ENDIF.

  SELECT tabname FROM dd02l INTO lv_found UP TO 1 ROWS
    WHERE sqltab = iv_name AND tabclass = 'APPEND' AND as4local <> 'A'
    ORDER BY PRIMARY KEY.
  ENDSELECT.
  IF sy-subrc = 0.
    cv_subrc = 8.
    cv_message = |{ iv_name } has an inactive append { lv_found }: activate or discard it first|.
    RETURN.
  ENDIF.

  CALL FUNCTION 'DDIF_TABL_GET'
    EXPORTING
      name          = iv_name
      state         = 'A'
      langu         = lv_masterl
    IMPORTING
      gotstate      = lv_state
      dd02v_wa      = ls_dd02v
      dd09l_wa      = ls_dd09l
    TABLES
      dd03p_tab     = lt_dd03p
      dd05m_tab     = lt_dd05m
      dd08v_tab     = lt_dd08v
      dd12v_tab     = lt_dd12v
      dd17v_tab     = lt_dd17v
      dd35v_tab     = lt_dd35v
      dd36m_tab     = lt_dd36m
    EXCEPTIONS
      illegal_input = 1
      OTHERS        = 2.
  IF sy-subrc <> 0 OR lv_state IS INITIAL OR ls_dd02v IS INITIAL.
    cv_subrc = 8.
    cv_message = |{ iv_name } could not be read, nothing changed|.
    RETURN.
  ENDIF.
  IF ls_dd02v-tabclass <> 'TRANSP' AND ls_dd02v-tabclass <> 'INTTAB'
     AND ls_dd02v-tabclass <> 'APPEND'.
    cv_subrc = 8.
    cv_message = |{ iv_name } has table class { ls_dd02v-tabclass }: only tables, structures and appends|.
    RETURN.
  ENDIF.
  lt_old = lt_dd03p.

* rows expanded from includes / appends belong to those objects
  DELETE lt_dd03p WHERE adminfield <> '0'.
* never write appended fields back as fields of this object
  SELECT tabname FROM dd02l INTO TABLE lt_append
    WHERE sqltab = iv_name AND tabclass = 'APPEND' AND as4local = 'A'.
  LOOP AT lt_append INTO lv_append.
    SELECT fieldname FROM dd03l APPENDING TABLE lt_appfld
      WHERE tabname = lv_append AND as4local = 'A'.
  ENDLOOP.
  LOOP AT lt_appfld INTO lv_appfld.
    IF lv_appfld(1) = '.'.
      CONTINUE.
    ENDIF.
    DELETE lt_dd03p WHERE fieldname = lv_appfld.
    DELETE lt_old WHERE fieldname = lv_appfld.
  ENDLOOP.
  SORT lt_dd03p BY position.

* --- remove ---------------------------------------------------------
  LOOP AT ls_in-remove INTO lv_remove.
    TRANSLATE lv_remove TO UPPER CASE.
    lv_name_f = lv_remove.
    READ TABLE lt_dd03p INTO ls_cur WITH KEY fieldname = lv_name_f.
    IF sy-subrc <> 0 OR lv_name_f(1) = '.'.
      cv_subrc = 8.
      cv_message = |{ lv_name_f } is not an own field of { iv_name } (fields of an include or append are changed there)|.
      RETURN.
    ENDIF.
    APPEND lv_name_f TO lt_removed.
    APPEND lv_name_f TO lt_touched.
    IF ls_cur-keyflag = 'X'.
      lv_risk = |{ lv_risk } remove key { lv_name_f };|.
    ELSE.
      lv_risk = |{ lv_risk } remove { lv_name_f };|.
    ENDIF.
    DELETE lt_dd03p WHERE fieldname = lv_name_f.
  ENDLOOP.

* --- change ---------------------------------------------------------
  LOOP AT ls_in-change INTO ls_change.
    TRANSLATE: ls_change-fieldname TO UPPER CASE, ls_change-rollname TO UPPER CASE,
               ls_change-datatype TO UPPER CASE, ls_change-reftable TO UPPER CASE,
               ls_change-reffield TO UPPER CASE.
    lv_name_f = ls_change-fieldname.
    READ TABLE lt_dd03p ASSIGNING <ls_row> WITH KEY fieldname = lv_name_f.
    IF sy-subrc <> 0 OR lv_name_f(1) = '.'.
      cv_subrc = 8.
      cv_message = |{ lv_name_f } is not an own field of { iv_name } (fields of an include or append are changed there)|.
      RETURN.
    ENDIF.
    APPEND lv_name_f TO lt_touched.
    lv_old_len = <ls_row>-leng.

    IF ls_change-rollname IS NOT INITIAL.
      IF ls_change-rollname <> <ls_row>-rollname.
        lv_risk = |{ lv_risk } new data element for { lv_name_f };|.
      ENDIF.
      CLEAR: <ls_row>-datatype, <ls_row>-leng, <ls_row>-decimals,
             <ls_row>-inttype, <ls_row>-intlen, <ls_row>-domname.
      <ls_row>-rollname = ls_change-rollname.
      <ls_row>-comptype = 'E'.
    ELSEIF ls_change-datatype IS NOT INITIAL OR ls_change-leng IS NOT INITIAL
        OR ls_change-decimals IS NOT INITIAL.
      IF <ls_row>-rollname IS NOT INITIAL AND ls_change-datatype IS INITIAL.
        cv_subrc = 8.
        cv_message = |{ lv_name_f } takes its type from data element { <ls_row>-rollname }: give another data element, or data_type and length|.
        RETURN.
      ENDIF.
      IF ls_change-datatype IS NOT INITIAL AND ls_change-datatype <> <ls_row>-datatype.
        lv_risk = |{ lv_risk } new type for { lv_name_f };|.
      ENDIF.
      IF ls_change-leng IS NOT INITIAL.
        lv_new_len = ls_change-leng.
        IF lv_new_len < lv_old_len.
          lv_risk = |{ lv_risk } shorter { lv_name_f };|.
        ENDIF.
        <ls_row>-leng = lv_new_len.
      ENDIF.
      IF ls_change-decimals IS NOT INITIAL.
        lv_new_len = ls_change-decimals.
        IF lv_new_len <> <ls_row>-decimals.
          lv_risk = |{ lv_risk } new decimals for { lv_name_f };|.
        ENDIF.
        <ls_row>-decimals = lv_new_len.
      ENDIF.
      IF ls_change-datatype IS NOT INITIAL.
        <ls_row>-datatype = ls_change-datatype.
      ENDIF.
      IF <ls_row>-rollname IS NOT INITIAL.
        lv_risk = |{ lv_risk } data element { <ls_row>-rollname } removed from { lv_name_f };|.
      ENDIF.
      CLEAR: <ls_row>-rollname, <ls_row>-comptype, <ls_row>-domname,
             <ls_row>-inttype, <ls_row>-intlen.
    ENDIF.
    IF ls_change-ddtext IS NOT INITIAL.
      IF <ls_row>-rollname IS NOT INITIAL.
        cv_subrc = 8.
        cv_message = |{ lv_name_f } takes its text from data element { <ls_row>-rollname }: change the text there|.
        RETURN.
      ENDIF.
      <ls_row>-ddtext = ls_change-ddtext.
    ENDIF.
    IF ls_change-reftable IS NOT INITIAL.
      <ls_row>-reftable = ls_change-reftable.
    ENDIF.
    IF ls_change-reffield IS NOT INITIAL.
      <ls_row>-reffield = ls_change-reffield.
      IF <ls_row>-reftable IS INITIAL.
        <ls_row>-reftable = iv_name.
      ENDIF.
    ENDIF.
    IF ls_change-keyflag = 'X' AND <ls_row>-keyflag <> 'X'.
      <ls_row>-keyflag = 'X'.
      <ls_row>-notnull = 'X'.
      lv_risk = |{ lv_risk } { lv_name_f } becomes key;|.
    ELSEIF ls_change-keyflag = '-' AND <ls_row>-keyflag = 'X'.
      CLEAR <ls_row>-keyflag.
      lv_risk = |{ lv_risk } { lv_name_f } no longer key;|.
    ENDIF.
    IF ls_change-notnull = 'X'.
      <ls_row>-notnull = 'X'.
    ELSEIF ls_change-notnull = '-'.
      CLEAR <ls_row>-notnull.
    ENDIF.
  ENDLOOP.

* --- add ------------------------------------------------------------
  LOOP AT ls_in-add INTO ls_field.
    TRANSLATE ls_field-fieldname TO UPPER CASE.
    IF ls_field-fieldname IS INITIAL OR ls_field-fieldname(1) = '.'.
      cv_subrc = 8.
      cv_message = 'Every new field needs a plain field name'.
      RETURN.
    ENDIF.
    READ TABLE lt_old TRANSPORTING NO FIELDS WITH KEY fieldname = ls_field-fieldname.
    IF sy-subrc <> 0.
      READ TABLE lt_appfld TRANSPORTING NO FIELDS WITH KEY table_line = ls_field-fieldname.
    ENDIF.
    IF sy-subrc = 0.
      cv_subrc = 8.
      cv_message = |Field { ls_field-fieldname } already exists in { iv_name }|.
      RETURN.
    ENDIF.
    ls_field-tabname = iv_name.
    ls_field-ddlanguage = lv_masterl.
    IF ls_field-keyflag = 'X'.
*     right after the last key row
      lv_index = 1.
      LOOP AT lt_dd03p INTO ls_cur WHERE keyflag = 'X'.
        lv_index = sy-tabix + 1.
      ENDLOOP.
      INSERT ls_field INTO lt_dd03p INDEX lv_index.
      lv_risk = |{ lv_risk } new key { ls_field-fieldname };|.
    ELSE.
      APPEND ls_field TO lt_dd03p.
    ENDIF.
    APPEND ls_field-fieldname TO lt_touched.
  ENDLOOP.

* keys must stay together at the start
  LOOP AT lt_dd03p INTO ls_cur.
    IF ls_cur-keyflag <> 'X'.
      lv_nonkey = abap_true.
    ELSEIF lv_nonkey = abap_true.
      cv_subrc = 8.
      cv_message = |Key field { ls_cur-fieldname } would follow a non-key field|.
      RETURN.
    ENDIF.
  ENDLOOP.

* first drop the own foreign key and search help of every removed field,
* so that removed fields which refer to each other do not block one another
  LOOP AT lt_removed INTO lv_name_f.
    DELETE lt_dd08v WHERE fieldname = lv_name_f.
    DELETE lt_dd05m WHERE fieldname = lv_name_f.
    DELETE lt_dd35v WHERE fieldname = lv_name_f.
    DELETE lt_dd36m WHERE fieldname = lv_name_f.
  ENDLOOP.

* a removed field must not be in use by what stays in this definition
  LOOP AT lt_removed INTO lv_name_f.
    LOOP AT lt_dd03p INTO ls_cur WHERE reftable = iv_name AND reffield = lv_name_f.
      cv_subrc = 8.
      cv_message = |{ lv_name_f } is the reference field of { ls_cur-fieldname }: change that first|.
      RETURN.
    ENDLOOP.
    LOOP AT lt_dd17v TRANSPORTING NO FIELDS WHERE fieldname = lv_name_f.
      cv_subrc = 8.
      cv_message = |{ lv_name_f } is used by a secondary index: change the index in SE11 first|.
      RETURN.
    ENDLOOP.
    LOOP AT lt_dd05m TRANSPORTING NO FIELDS WHERE fortable = iv_name AND forkey = lv_name_f.
      cv_subrc = 8.
      cv_message = |{ lv_name_f } is part of another field's foreign key: change that in SE11 first|.
      RETURN.
    ENDLOOP.
    LOOP AT lt_dd36m ASSIGNING <ls_map>.
      ASSIGN COMPONENT 'SHTABLE' OF STRUCTURE <ls_map> TO <lv_tab>.
      CHECK sy-subrc = 0.
      ASSIGN COMPONENT 'SHFIELD' OF STRUCTURE <ls_map> TO <lv_fld>.
      CHECK sy-subrc = 0.
      IF <lv_tab> = iv_name AND <lv_fld> = lv_name_f.
        cv_subrc = 8.
        cv_message = |{ lv_name_f } feeds another field's search help: change that in SE11 first|.
        RETURN.
      ENDIF.
    ENDLOOP.
  ENDLOOP.

* The database tables behind this object: itself, the base table of an
* append, and every table that includes it (also through other includes)
  APPEND iv_name TO lt_dep.
  lv_index = 1.
  DO.
    READ TABLE lt_dep INTO lv_dep INDEX lv_index.
    IF sy-subrc <> 0.
      EXIT.
    ENDIF.
    lv_index = lv_index + 1.
    CLEAR lt_parent.
    SELECT sqltab FROM dd02l INTO TABLE lt_parent
      WHERE tabname = lv_dep AND tabclass = 'APPEND'.
    SELECT tabname FROM dd03l APPENDING TABLE lt_parent
      WHERE precfield = lv_dep AND fieldname LIKE '.INCLU%'.
    LOOP AT lt_parent INTO lv_parent.
      READ TABLE lt_dep TRANSPORTING NO FIELDS WITH KEY table_line = lv_parent.
      IF sy-subrc <> 0 AND lv_parent IS NOT INITIAL.
        APPEND lv_parent TO lt_dep.
      ENDIF.
    ENDLOOP.
  ENDDO.

  LOOP AT lt_dep INTO lv_dep.
    LOOP AT lt_removed INTO lv_name_f.
      SELECT indexname FROM dd17s INTO lv_indexname UP TO 1 ROWS
        WHERE sqltab = lv_dep AND fieldname = lv_name_f ORDER BY PRIMARY KEY.
      ENDSELECT.
      IF sy-subrc = 0.
        cv_subrc = 8.
        cv_message = |{ lv_name_f } is used by index { lv_indexname } of { lv_dep }: change the index in SE11 first|.
        RETURN.
      ENDIF.
    ENDLOOP.
*   data at risk: only a database table with rows can lose something
    IF lv_risk IS INITIAL OR ls_in-allow_data_loss = 'X'.
      CONTINUE.
    ENDIF.
    SELECT SINGLE tabclass FROM dd02l INTO lv_class
      WHERE tabname = lv_dep AND as4local = 'A'.
    IF sy-subrc <> 0 OR lv_class <> 'TRANSP'.
      CONTINUE.
    ENDIF.
    TRY.
        CREATE DATA lr_row TYPE (lv_dep).
        ASSIGN lr_row->* TO <ls_any>.
        SELECT * INTO <ls_any> FROM (lv_dep) CLIENT SPECIFIED UP TO 1 ROWS.
        ENDSELECT.
        IF sy-subrc = 0.
          cv_subrc = 8.
          cv_message = |Table { lv_dep } has rows and the change can lose data:{ lv_risk } nothing changed. Repeat with allow_data_loss only after the user approves|.
          RETURN.
        ENDIF.
      CATCH cx_root.
        cv_subrc = 8.
        cv_message = |Rows of { lv_dep } could not be checked, nothing changed|.
        RETURN.
    ENDTRY.
  ENDLOOP.

  LOOP AT lt_dd03p ASSIGNING <ls_row>.
    lv_pos = lv_pos + 1.
    <ls_row>-position = lv_pos.
  ENDLOOP.

  IF lv_package(1) <> '$'.
    lv_dev = lv_package.
    PERFORM register_corr_tabl USING iv_name lv_dev iv_transport
                             CHANGING cv_subrc cv_message.
    IF cv_subrc <> 0.
      RETURN.
    ENDIF.
  ENDIF.

  CALL FUNCTION 'DDIF_TABL_PUT'
    EXPORTING
      name              = iv_name
      dd02v_wa          = ls_dd02v
      dd09l_wa          = ls_dd09l
    TABLES
      dd03p_tab         = lt_dd03p
      dd05m_tab         = lt_dd05m
      dd08v_tab         = lt_dd08v
      dd35v_tab         = lt_dd35v
      dd36m_tab         = lt_dd36m
    EXCEPTIONS
      tabl_not_found    = 1
      name_inconsistent = 2
      tabl_inconsistent = 3
      put_failure       = 4
      put_refused       = 5
      error_message     = 7
      OTHERS            = 6.
  cv_subrc = sy-subrc.
  IF sy-subrc <> 0.
    IF sy-msgid IS NOT INITIAL.
      MESSAGE ID sy-msgid TYPE 'E' NUMBER sy-msgno
              WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_msg.
    ENDIF.
    cv_message = |DDIF_TABL_PUT failed (sy-subrc={ cv_subrc }) { lv_msg }|.
    RETURN.
  ENDIF.

  IF lv_package(1) <> '$'.
    PERFORM record_to_req_tabl USING iv_name lv_dev iv_transport
                               CHANGING cv_subrc cv_message.
    IF cv_subrc <> 0.
      RETURN.
    ENDIF.
    PERFORM refresh_wb_tree_tabl USING lv_dev.
  ENDIF.

* compare the saved inactive version with the old definition
  CALL FUNCTION 'DDIF_TABL_GET'
    EXPORTING
      name          = iv_name
      state         = 'M'
      langu         = lv_masterl
    IMPORTING
      dd02v_wa      = ls_dd02n
    TABLES
      dd03p_tab     = lt_new
      dd05m_tab     = lt_new05
      dd08v_tab     = lt_new08
      dd35v_tab     = lt_new35
      dd36m_tab     = lt_new36
    EXCEPTIONS
      illegal_input = 1
      OTHERS        = 2.
  lv_index = sy-subrc.
* a deleted foreign key / search help stays in the inactive version as a
* marker row of the removed field: it is not part of the new definition
  LOOP AT lt_removed INTO lv_name_f.
    DELETE lt_new05 WHERE fieldname = lv_name_f.
    DELETE lt_new08 WHERE fieldname = lv_name_f.
    DELETE lt_new35 WHERE fieldname = lv_name_f.
    DELETE lt_new36 WHERE fieldname = lv_name_f.
  ENDLOOP.
* the active version also carries the foreign keys / search helps of the
* fields expanded from includes; the saved inactive version holds only the
* include row, so they are missing there: compare own fields only
  ls_own-sign   = 'I'.
  ls_own-option = 'EQ'.
  LOOP AT lt_dd03p INTO ls_field WHERE fieldname(1) <> '.'.
    ls_own-low = ls_field-fieldname.
    APPEND ls_own TO lr_own.
  ENDLOOP.
  IF lr_own IS NOT INITIAL.
    DELETE lt_dd05m WHERE fieldname NOT IN lr_own.
    DELETE lt_dd08v WHERE fieldname NOT IN lr_own.
    DELETE lt_dd35v WHERE fieldname NOT IN lr_own.
    DELETE lt_dd36m WHERE fieldname NOT IN lr_own.
    DELETE lt_new05 WHERE fieldname NOT IN lr_own.
    DELETE lt_new08 WHERE fieldname NOT IN lr_own.
    DELETE lt_new35 WHERE fieldname NOT IN lr_own.
    DELETE lt_new36 WHERE fieldname NOT IN lr_own.
  ENDIF.
* the change is saved as an inactive version: say how to go on from there
  lv_retry = |Check it with GetTable version=inactive: activate it if it is right, else return to the active version in SE11|.
  IF lv_index <> 0
     OR lines( lt_new05 ) <> lines( lt_dd05m )
     OR lines( lt_new08 ) <> lines( lt_dd08v )
     OR lines( lt_new35 ) <> lines( lt_dd35v )
     OR lines( lt_new36 ) <> lines( lt_dd36m )
     OR ls_dd02n-tabclass <> ls_dd02v-tabclass
     OR ls_dd02n-contflag <> ls_dd02v-contflag
     OR ls_dd02n-clidep <> ls_dd02v-clidep
     OR ls_dd02n-exclass <> ls_dd02v-exclass.
    cv_subrc = 8.
    cv_message = |{ iv_name }: saved version differs from the old one, NOT activated. { lv_retry }|.
    RETURN.
  ENDIF.
* every field nobody asked about is still there, unchanged
  LOOP AT lt_old INTO ls_old.
*   the saved inactive version holds the include row only, its fields are
*   expanded at activation: compare own rows and the include rows
    IF ls_old-adminfield <> '0'.
      CONTINUE.
    ENDIF.
    IF ls_old-fieldname(1) = '.'.
      IF ls_old-fieldname CP '.INCLU*'.
        READ TABLE lt_new TRANSPORTING NO FIELDS
          WITH KEY fieldname = ls_old-fieldname precfield = ls_old-precfield.
        IF sy-subrc <> 0.
          cv_subrc = 8.
          cv_message = |{ iv_name }: include { ls_old-precfield } would be lost, NOT activated. { lv_retry }|.
          RETURN.
        ENDIF.
      ENDIF.
      CONTINUE.
    ENDIF.
    READ TABLE lt_touched TRANSPORTING NO FIELDS WITH KEY table_line = ls_old-fieldname.
    IF sy-subrc = 0.
      CONTINUE.
    ENDIF.
    READ TABLE lt_new INTO ls_new WITH KEY fieldname = ls_old-fieldname.
    IF sy-subrc <> 0
       OR ls_new-keyflag <> ls_old-keyflag
       OR ls_new-rollname <> ls_old-rollname
       OR ls_new-datatype <> ls_old-datatype
       OR ls_new-leng <> ls_old-leng
       OR ls_new-decimals <> ls_old-decimals
       OR ls_new-notnull <> ls_old-notnull
       OR ls_new-checktable <> ls_old-checktable
       OR ls_new-reftable <> ls_old-reftable
       OR ls_new-reffield <> ls_old-reffield.
      cv_subrc = 8.
      cv_message = |{ iv_name }: field { ls_old-fieldname } would change, NOT activated. { lv_retry }|.
      RETURN.
    ENDIF.
  ENDLOOP.
  LOOP AT lt_touched INTO lv_name_f.
    READ TABLE lt_removed TRANSPORTING NO FIELDS WITH KEY table_line = lv_name_f.
    lv_index = sy-subrc.
    READ TABLE lt_new TRANSPORTING NO FIELDS WITH KEY fieldname = lv_name_f.
    IF ( lv_index = 0 AND sy-subrc = 0 ) OR ( lv_index <> 0 AND sy-subrc <> 0 ).
      cv_subrc = 8.
      cv_message = |{ iv_name }: { lv_name_f } was not saved as asked, NOT activated. { lv_retry }|.
      RETURN.
    ENDIF.
  ENDLOOP.

  cv_subrc = 0.
  cv_message = |{ lines( lt_touched ) } field(s) of { iv_name } saved inactive; call ZMCP_ADT_DDIC_ACTIVATE to activate|.
  cv_result = |\{"saved":true,"state":"I","name":"{ iv_name }"\}|.

ENDFORM.
