FUNCTION zmcp_adt_ddic_doma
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

* ZMCP_ADT_DDIC_DOMA — ECC 7.40 DDIC domain fallback (ECC-only).
*
* Scope: lets the MCP client create/update/delete domains on ECC where
* the native ADT handler does not cover DDIC writes. S/4HANA uses ADT
* directly and does NOT install this FM.
*
* Actions:
*   CREATE / UPDATE — writes inactive; caller invokes
*                     ZMCP_ADT_DDIC_ACTIVATE(type='DOMA') next.
*   DELETE          — deletes via RS_DD_DELETE_OBJ.
*
* Package / transport strategy:
*   iv_devclass '$TMP' → TR_TADIR_INTERFACE writes the local TADIR entry,
*     then PUT (activation does NOT create TADIR — verified on ECC 7.40).
*   iv_devclass = real package (non-$TMP):
*     1. RS_CORR_INSERT            — creates TADIR with package+author
*     2. DDIF_DOMA_PUT             — stages inactive version
*     3. TR_RECORD_OBJ_CHANGE_TO_REQ — appends object to transport
*     4. WB_TREE_ACTUALIZE         — refreshes SE80 object-tree cache
*                                     (EU_<package>) so the new object
*                                     appears without manual Ctrl+F5
*     5. Caller invokes ZMCP_ADT_DDIC_ACTIVATE separately.
*
* Payload JSON (CREATE / UPDATE):
*   {
*     "dd01v": { "DOMNAME":"Y...","DDLANGUAGE":"E",
*                "DATATYPE":"CHAR","LENG":"000010",
*                "OUTPUTLEN":"000010","DDTEXT":"..." },
*     "dd07v": [ { "VALPOS":"0001","DOMVALUE_L":"A","DDTEXT":"Alpha" } ]
*   }

  DATA: lv_name    TYPE ddobjname,
        ls_dd01v   TYPE dd01v,
        lt_dd07v   TYPE STANDARD TABLE OF dd07v WITH DEFAULT KEY,
        lv_objtype TYPE rsedd0-ddobjtype,
        lv_trkorr  TYPE e070-trkorr.
  DATA: lv_action   TYPE string,
        lv_devclass TYPE string,
        lv_payload  TYPE string.

  CLEAR: ev_subrc, ev_message, ev_result.

  lv_name    = to_upper( iv_name ).
  lv_trkorr  = iv_transport.
  lv_objtype = 'DOMA'.

  lv_action   = iv_action.
  lv_devclass = iv_devclass.
  lv_payload  = iv_payload_json.

* MERGE: change only what the caller sent. The current definition is read
* first and the result is then saved through the UPDATE path below.
  IF iv_action = 'MERGE'.
    PERFORM merge_doma USING lv_name iv_transport iv_payload_json
                       CHANGING lv_devclass lv_payload ev_subrc ev_message.
    IF ev_subrc <> 0.
      RETURN.
    ENDIF.
    lv_action = 'UPDATE'.
  ENDIF.

  TRY.
      CASE lv_action.

        WHEN 'CREATE' OR 'UPDATE'.
          IF lv_payload IS INITIAL.
            ev_subrc   = 4.
            ev_message = 'iv_payload_json required for CREATE/UPDATE'.
            RETURN.
          ENDIF.

          IF lv_devclass IS NOT INITIAL AND lv_devclass <> '$TMP'.
            PERFORM register_corr_doma USING lv_name lv_devclass iv_transport
                                     CHANGING ev_subrc ev_message.
            IF ev_subrc <> 0.
              RETURN.
            ENDIF.
          ELSEIF lv_devclass = '$TMP'.
            " Local object: write the TADIR entry directly. Without it the
            " object is invisible to the repository search and a later
            " delete asks for a package / request in a dialog.
            PERFORM register_local_doma USING lv_name
                                        CHANGING ev_subrc ev_message.
            IF ev_subrc <> 0.
              RETURN.
            ENDIF.
          ENDIF.

          DATA: BEGIN OF ls_payload_d,
                  dd01v TYPE dd01v,
                  dd07v TYPE STANDARD TABLE OF dd07v WITH DEFAULT KEY,
                END OF ls_payload_d.

          /ui2/cl_json=>deserialize(
            EXPORTING json = lv_payload
            CHANGING  data = ls_payload_d ).

          ls_dd01v = ls_payload_d-dd01v.
          lt_dd07v = ls_payload_d-dd07v.
          ls_dd01v-domname = lv_name.

          LOOP AT lt_dd07v ASSIGNING FIELD-SYMBOL(<ls_fv>).
            <ls_fv>-domname = lv_name.
          ENDLOOP.

          CALL FUNCTION 'DDIF_DOMA_PUT'
            EXPORTING
              name              = lv_name
              dd01v_wa          = ls_dd01v
            TABLES
              dd07v_tab         = lt_dd07v
            EXCEPTIONS
              doma_not_found    = 1
              name_inconsistent = 2
              doma_inconsistent = 3
              put_failure       = 4
              put_refused       = 5
              OTHERS            = 6.

          ev_subrc = sy-subrc.
          IF sy-subrc <> 0.
            ev_message = |DDIF_DOMA_PUT failed (sy-subrc={ sy-subrc })|.
            RETURN.
          ENDIF.

          IF lv_devclass IS NOT INITIAL AND lv_devclass <> '$TMP' AND iv_transport IS NOT INITIAL.
            PERFORM record_to_req_doma USING lv_name lv_devclass iv_transport
                                     CHANGING ev_subrc ev_message.
            IF ev_subrc <> 0.
              RETURN.
            ENDIF.
          ENDIF.

          IF lv_devclass IS NOT INITIAL AND lv_devclass <> '$TMP'.
            PERFORM refresh_wb_tree_doma USING lv_devclass.
          ENDIF.

          ev_subrc   = 0.
          ev_message = |Domain { lv_name } staged inactive; call ZMCP_ADT_DDIC_ACTIVATE to activate|.
          ev_result  = |\{"saved":true,"state":"I","name":"{ lv_name }"\}|.

        WHEN 'DELETE'.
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
            ev_message = |RS_DD_DELETE_OBJ failed for DOMA { lv_name } (sy-subrc={ sy-subrc })|.
          ELSE.
            IF iv_devclass IS NOT INITIAL AND iv_devclass <> '$TMP'.
              PERFORM refresh_wb_tree_doma USING iv_devclass.
            ENDIF.
            ev_message = |Domain { lv_name } deleted|.
            ev_result  = |\{"deleted":true,"name":"{ lv_name }"\}|.
          ENDIF.

        WHEN OTHERS.
          ev_subrc   = 4.
          ev_message = |Unknown action: { iv_action }. Use CREATE / UPDATE / MERGE / DELETE.|.

      ENDCASE.

    CATCH cx_root INTO DATA(lx_root).
      ev_subrc   = 8.
      ev_message = lx_root->get_text( ).
  ENDTRY.

ENDFUNCTION.


*&---------------------------------------------------------------------*
*& Form register_corr_doma — TADIR + package via RS_CORR_INSERT
*&---------------------------------------------------------------------*
FORM register_corr_doma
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
          object_class              = 'DOMA'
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


*&---------------------------------------------------------------------*
*& Form register_local_doma — local ($TMP) TADIR entry
*&---------------------------------------------------------------------*
FORM register_local_doma
  USING iv_name    TYPE ddobjname
  CHANGING ev_subrc   TYPE i
           ev_message TYPE string.

  DATA lv_obj_name TYPE tadir-obj_name.
  lv_obj_name = iv_name.

  CALL FUNCTION 'TR_TADIR_INTERFACE'
    EXPORTING
      wi_test_modus       = ' '
      wi_tadir_pgmid      = 'R3TR'
      wi_tadir_object     = 'DOMA'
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


*&---------------------------------------------------------------------*
*& Form record_to_req_doma — append to transport request
*&---------------------------------------------------------------------*
FORM record_to_req_doma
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
  ls_ko200-object     = 'DOMA'.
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
      ev_message = |Recorded { lv_cnt } TADIR entries for DOMA { iv_name } -> { iv_transport }|.

    CATCH cx_root INTO DATA(lx_root).
      ev_subrc   = 8.
      ev_message = |TR_RECORD_OBJ_CHANGE_TO_REQ exception: { lx_root->get_text( ) }|.
  ENDTRY.

ENDFORM.


*&---------------------------------------------------------------------*
*& Form refresh_wb_tree_doma — SE80 object tree cache refresh
*&---------------------------------------------------------------------*
* Calls WB_TREE_ACTUALIZE (FG SEWB) with TREE_NAME='EU_<package>' to
* regenerate the Repository Browser object list + index for the
* package, so newly staged / deleted DDIC objects appear without the
* user having to Ctrl+F5 in SE80. Best-effort: any failure here is
* swallowed since the DDIC object itself is already persisted and the
* sole purpose of this call is cache refresh.
FORM refresh_wb_tree_doma USING iv_devclass TYPE string.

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
*& Form merge_doma — current definition plus the sent attributes
*&---------------------------------------------------------------------*
FORM merge_doma
  USING    iv_name      TYPE ddobjname
           iv_transport TYPE string
           iv_payload   TYPE string
  CHANGING cv_devclass  TYPE string
           cv_payload   TYPE string
           cv_subrc     TYPE i
           cv_message   TYPE string.

  DATA: BEGIN OF ls_cur,
          dd01v TYPE dd01v,
          dd07v TYPE STANDARD TABLE OF dd07v WITH DEFAULT KEY,
        END OF ls_cur.
  DATA: ls_old     TYPE dd01v,
        ls_dd07v   TYPE dd07v,
        ls_t000    TYPE t000,
        lo_struct  TYPE REF TO cl_abap_structdescr,
        ls_comp    TYPE abap_compdescr,
        lv_tadir   TYPE tadir-obj_name,
        lv_package TYPE tadir-devclass,
        lv_masterl TYPE tadir-masterlang,
        lv_found   TYPE ddobjname,
        lv_state   TYPE ddgotstate,
        lv_auth    TYPE c LENGTH 40,
        lv_lost    TYPE string,
        lv_key     TYPE string,
        lx_merge   TYPE REF TO cx_root.
  FIELD-SYMBOLS: <old> TYPE any,
                 <new> TYPE any,
                 <ls_old> TYPE any,
                 <ls_new> TYPE any.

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
  IF iv_payload IS INITIAL.
    cv_subrc = 4.
    cv_message = 'iv_payload_json required for MERGE'.
    RETURN.
  ENDIF.

  lv_tadir = iv_name.
  SELECT SINGLE devclass masterlang FROM tadir INTO (lv_package, lv_masterl)
    WHERE pgmid = 'R3TR' AND object = 'DOMA' AND obj_name = lv_tadir.
  IF sy-subrc <> 0 OR lv_package IS INITIAL.
    cv_subrc = 4.
    cv_message = |Domain { iv_name } has no package entry (TADIR), nothing changed|.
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
    ID 'OBJTYPE' FIELD 'DOMA'
    ID 'OBJNAME' FIELD lv_auth
    ID 'P_GROUP' DUMMY
    ID 'ACTVT' FIELD '02'.
  IF sy-subrc <> 0.
    cv_subrc = 8.
    cv_message = |No authorization (S_DEVELOP 02) for { iv_name }|.
    RETURN.
  ENDIF.

* someone's pending change must not be activated along with this one
  SELECT domname FROM dd01l INTO lv_found UP TO 1 ROWS
    WHERE domname = iv_name AND as4local <> 'A' ORDER BY PRIMARY KEY.
  ENDSELECT.
  IF sy-subrc = 0.
    cv_subrc = 8.
    cv_message = |{ iv_name } has an inactive version: activate or discard it first|.
    RETURN.
  ENDIF.

  CALL FUNCTION 'DDIF_DOMA_GET'
    EXPORTING
      name          = iv_name
      state         = 'A'
      langu         = lv_masterl
    IMPORTING
      gotstate      = lv_state
      dd01v_wa      = ls_cur-dd01v
    TABLES
      dd07v_tab     = ls_cur-dd07v
    EXCEPTIONS
      illegal_input = 1
      OTHERS        = 2.
  IF sy-subrc <> 0 OR lv_state IS INITIAL.
    cv_subrc = 8.
    cv_message = |Domain { iv_name } could not be read, nothing changed|.
    RETURN.
  ENDIF.

  TRY.
    ls_old = ls_cur-dd01v.
* appended values would be written back as own values
  LOOP AT ls_cur-dd07v INTO ls_dd07v WHERE appval IS NOT INITIAL.
    cv_subrc = 8.
    cv_message = 'Domain has appended values: change it in SE11'.
    RETURN.
  ENDLOOP.
  IF iv_payload CS '"dd07v"'.
*   replacing fixed values would drop ranges / appended values
    LOOP AT ls_cur-dd07v INTO ls_dd07v.
      IF ls_dd07v-domvalue_h IS NOT INITIAL OR ls_dd07v-appval IS NOT INITIAL.
        cv_subrc = 8.
        cv_message = 'Domain has value ranges or appended values: change them in SE11'.
        RETURN.
      ENDIF.
    ENDLOOP.
    CLEAR ls_cur-dd07v.
  ENDIF.
  /ui2/cl_json=>deserialize( EXPORTING json = iv_payload CHANGING data = ls_cur ).
  IF iv_payload CS '"dd07v"'.
    LOOP AT ls_cur-dd07v ASSIGNING FIELD-SYMBOL(<ls_text>).
      <ls_text>-ddlanguage = lv_masterl.
    ENDLOOP.
  ENDIF.
  ASSIGN ls_old TO <ls_old>.
  ASSIGN ls_cur-dd01v TO <ls_new>.
    CATCH cx_root INTO lx_merge.
      cv_subrc = 8.
      cv_message = lx_merge->get_text( ).
      RETURN.
  ENDTRY.

* nothing the caller did not name may become empty
  lo_struct ?= cl_abap_typedescr=>describe_by_data( <ls_old> ).
  LOOP AT lo_struct->components INTO ls_comp.
    ASSIGN COMPONENT ls_comp-name OF STRUCTURE <ls_old> TO <old>.
    ASSIGN COMPONENT ls_comp-name OF STRUCTURE <ls_new> TO <new>.
    lv_key = |"{ ls_comp-name }"|.
    IF <old> IS NOT INITIAL AND <new> IS INITIAL AND iv_payload NS lv_key.
      lv_lost = |{ lv_lost } { ls_comp-name }|.
    ENDIF.
  ENDLOOP.
  IF lv_lost IS NOT INITIAL.
    cv_subrc = 8.
    cv_message = |Update refused, these attributes would be lost:{ lv_lost }|.
    RETURN.
  ENDIF.

  cv_payload = /ui2/cl_json=>serialize( data = ls_cur ).
* $TMP: no package, so the TADIR entry is left alone
  IF lv_package = '$TMP'.
    CLEAR cv_devclass.
  ELSE.
    cv_devclass = lv_package.
  ENDIF.

ENDFORM.
