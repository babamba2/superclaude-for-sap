FUNCTION zmcp_cts_manage
  IMPORTING
    VALUE(iv_action)  TYPE string
    VALUE(iv_params)  TYPE string
  EXPORTING
    VALUE(ev_subrc)   TYPE sysubrc
    VALUE(ev_message) TYPE string
    VALUE(ev_result)  TYPE string.

* ZMCP_CTS_MANAGE - create and change transport requests through the CTS
* function modules, for systems whose ADT cannot do it (BASIS < 7.50: the
* /sap/bc/cts/transportrequests endpoint has no create).
*
* Function group ZMCP_ADT_UTILS, NOT remote-enabled - ZMCP_ADT_DISPATCH
* action CTS_MANAGE (its params JSON carries "action": CREATE / ADD_OBJECT / CHANGE) calls it (MCP tools
* CreateTransport fallback and UpdateTransport). ECC / BASIS 7.40+
* (/UI2/CL_JSON). WRITES to the transport system - DEV systems only.
*
* IV_ACTION / IV_PARAMS (JSON)
*   CREATE      {"type":"workbench|customizing","description":"...","target":"SID|SID.nnn|/GROUP/"}
*               owner is always the connected user (a task for the owner is created
*               too); no target, "-" or "LOCAL" = a local request (target LOCAL;
*               an empty target would take the default consolidation target)
*   ADD_OBJECT  {"request":"HKDK...","objects":[{"pgmid":"R3TR","object":"PROG","obj_name":"ZFOO"}]}
*   CHANGE      {"request":"HKDK...","description":"...","target":"SID","owner":"USER"}
*               a field left out stays as it is; target "-" or "LOCAL" clears it;
*               owner is changed last (the request is then no longer the caller's)
*
* Guards (everything is checked before anything is written):
*   development client (T000-CCCATEGORY C or D; production, test, training and
*   SAP reference clients are refused); request only, never
*   a task; the request is locked FIRST and read / checked under the lock;
*   type K / W; modifiable (status D); owned by the connected user;
*   S_TRANSPRT change authority; changeable per TRINT_CHECK_REQUEST_CHANGEABLE
*   (system, client, release); a new target passes TR_CHECK_TRANSPORT_TARGET and
*   TR_REQ_CHECK_HEADER; objects of ADD_OBJECT are Z / Y; at most 50 objects;
*   owner names longer than 12 characters are refused.
*   a target change to LOCAL is refused while the request holds objects.
*   NO release, NO delete, NO task handling (ADD_OBJECT may still make the
*   caller's own task through the standard CTS recording, as in SE09).
*
* EV_RESULT  {"request","task","type","description","target","owner","client",
*             "status","added":[],"changed":[]}   (read back from E070 / E07T / E071)
* EV_SUBRC   0 ok, 4 refused (nothing changed), 8 error

  TYPES: BEGIN OF ty_obj,
           pgmid    TYPE string,
           object   TYPE string,
           obj_name TYPE string,
         END OF ty_obj,
         ty_objs TYPE STANDARD TABLE OF ty_obj WITH DEFAULT KEY,
         ty_strs TYPE STANDARD TABLE OF string WITH DEFAULT KEY,
         BEGIN OF ty_input,
           type        TYPE string,
           description TYPE string,
           target      TYPE string,
           owner       TYPE string,
           request     TYPE string,
           objects     TYPE ty_objs,
         END OF ty_input,
         BEGIN OF ty_result,
           request     TYPE string,
           task        TYPE string,
           type        TYPE string,
           description TYPE string,
           target      TYPE string,
           owner       TYPE string,
           client      TYPE string,
           status      TYPE string,
           added       TYPE ty_strs,
           changed     TYPE ty_strs,
         END OF ty_result.

  DATA: ls_in      TYPE ty_input,
        ls_result  TYPE ty_result,
        ls_e070    TYPE e070,
        ls_e07t    TYPE e07t,
        ls_hdr     TYPE trwbo_request_header,
        lt_tasks   TYPE trwbo_request_headers,
        lt_obj     TYPE tredt_objects,
        ls_obj     LIKE LINE OF lt_obj,
        lv_cccat   TYPE t000-cccategory,
        lv_action  TYPE string,
        lv_trkorr  TYPE e070-trkorr,
        lv_type    TYPE trfunction,
        lv_text    TYPE e07t-as4text,
        lv_target  TYPE e070-tarsystem,
        lv_owner   TYPE e070-as4user,
        lv_objname TYPE e071-obj_name,
        lv_msg     TYPE string,
        lv_locked  TYPE abap_bool,
        lv_desc    TYPE string,
        lv_kind    TYPE string,
        lv_ttype   TYPE c LENGTH 4,
        lv_owned   TYPE abap_bool,
        lv_norec   TYPE trboolean,
        lv_cur_user   TYPE e070-as4user,
        lv_cur_status TYPE e070-trstatus,
        lv_tasktype TYPE trfunction,
        lv_target_set TYPE abap_bool,
        lv_owner_in TYPE string,
        ls_hdr_new TYPE trwbo_request_header,
        lv_found   TYPE e071-trkorr.
  FIELD-SYMBOLS <ls_obj> TYPE ty_obj.

  ev_subrc = 0.
  CLEAR: ev_message, ev_result.
  ev_result = '{}'.
  lv_action = to_upper( condense( iv_action ) ).

  " ---- development-type clients only ---------------------------------
  SELECT SINGLE cccategory FROM t000 INTO lv_cccat WHERE mandt = sy-mandt.
  IF sy-subrc <> 0 OR ( lv_cccat <> 'C' AND lv_cccat <> 'D' ).
    ev_subrc = 4. ev_message = |CTS_MANAGE: client { sy-mandt } (role "{ lv_cccat }") - development clients only|.
    RETURN.
  ENDIF.

  IF iv_params IS NOT INITIAL.
    /ui2/cl_json=>deserialize( EXPORTING json = iv_params CHANGING data = ls_in ).
  ENDIF.

  DO 1 TIMES.

    CASE lv_action.

      " ================================================================
      WHEN 'CREATE'.
        lv_desc = condense( ls_in-description ).
        IF lv_desc IS INITIAL OR strlen( lv_desc ) > 60.
          ev_subrc = 4. ev_message = 'CTS_MANAGE: description required, at most 60 characters'.
          EXIT.
        ENDIF.
        lv_text = lv_desc.
        lv_kind = to_upper( condense( ls_in-type ) ).
        IF lv_kind IS INITIAL OR lv_kind = 'K' OR lv_kind = 'WORKBENCH'.
          lv_type = 'K'.
        ELSEIF lv_kind = 'W' OR lv_kind = 'CUSTOMIZING'.
          lv_type = 'W'.
        ELSE.
          ev_subrc = 4. ev_message = |CTS_MANAGE: type "{ ls_in-type }" - use workbench or customizing|.
          EXIT.
        ENDIF.
        lv_owner_in = to_upper( condense( ls_in-owner ) ).
        IF strlen( lv_owner_in ) > 12.
          ev_subrc = 4. ev_message = |CTS_MANAGE: user name { ls_in-owner } is longer than 12 characters|.
          EXIT.
        ENDIF.
        lv_owner = lv_owner_in.
        IF lv_owner IS NOT INITIAL AND lv_owner <> sy-uname.
          ev_subrc = 4. ev_message = 'CTS_MANAGE: a request is created for the connected user only - change the owner afterwards with CHANGE'.
          EXIT.
        ENDIF.
        lv_target = to_upper( condense( ls_in-target ) ).
        IF lv_target IS INITIAL OR lv_target = '-'.
          lv_target = 'LOCAL'.
        ENDIF.
        IF lv_target <> 'LOCAL'.
          CLEAR: sy-msgid, sy-msgno.
          CALL FUNCTION 'TR_CHECK_TRANSPORT_TARGET'
            EXPORTING  iv_target = lv_target
            EXCEPTIONS OTHERS    = 1.
          IF sy-subrc <> 0.
            IF sy-msgid IS INITIAL.
              lv_msg = 'no message'.
            ELSE.
              MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_msg.
            ENDIF.
            ev_subrc = 4. ev_message = |CTS_MANAGE: target { lv_target } refused: { lv_msg }|.
            EXIT.
          ENDIF.
        ENDIF.
        " TRINT_INSERT_NEW_COMM commits the request before it writes the task, so a refused task
        " would leave a request with no task and no number: check the create authority of both first
        IF lv_type = 'W'.
          lv_tasktype = 'Q'.
        ELSE.
          lv_tasktype = 'X'.
        ENDIF.
        CLEAR: sy-msgid, sy-msgno.
        CALL FUNCTION 'TR_AUTHORITY_CHECK_TRFUNCTION'
          EXPORTING  iv_trfunction = lv_type
                     iv_activity   = 'CREA'
          EXCEPTIONS OTHERS        = 1.
        IF sy-subrc = 0.
          CLEAR: sy-msgid, sy-msgno.
          CALL FUNCTION 'TR_AUTHORITY_CHECK_TRFUNCTION'
            EXPORTING  iv_trfunction = lv_tasktype
                       iv_activity   = 'CREA'
            EXCEPTIONS OTHERS        = 1.
        ENDIF.
        IF sy-subrc <> 0.
          IF sy-msgid IS INITIAL.
            lv_msg = 'no message'.
          ELSE.
            MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_msg.
          ENDIF.
          ev_subrc = 4. ev_message = |CTS_MANAGE: no authorization to create a request and its task: { lv_msg }|.
          EXIT.
        ENDIF.

        " iv_with_badi_check came with SAP Note 2205369: pass it only where the FM has it
        SELECT SINGLE parameter FROM fupararef INTO @DATA(lv_badi_par)
          WHERE funcname = 'TR_INSERT_REQUEST_WITH_TASKS' AND parameter = 'IV_WITH_BADI_CHECK'.
        CLEAR: sy-msgid, sy-msgno.
        IF sy-subrc = 0.
          CALL FUNCTION 'TR_INSERT_REQUEST_WITH_TASKS'
            EXPORTING  iv_type            = lv_type
                       iv_text            = lv_text
                       iv_owner           = sy-uname
                       iv_target          = lv_target
                       it_users           = VALUE scts_users( ( user = sy-uname ) )
                       iv_with_badi_check = 'X'
            IMPORTING  es_request_header  = ls_hdr
                       et_task_headers   = lt_tasks
            EXCEPTIONS insert_failed     = 1
                       enqueue_failed    = 2
                       error_message     = 9
                       OTHERS            = 3.
        ELSE.
          CALL FUNCTION 'TR_INSERT_REQUEST_WITH_TASKS'
            EXPORTING  iv_type            = lv_type
                       iv_text            = lv_text
                       iv_owner           = sy-uname
                       iv_target          = lv_target
                       it_users           = VALUE scts_users( ( user = sy-uname ) )
            IMPORTING  es_request_header  = ls_hdr
                       et_task_headers   = lt_tasks
            EXCEPTIONS insert_failed     = 1
                       enqueue_failed    = 2
                       error_message     = 9
                       OTHERS            = 3.
        ENDIF.
        IF sy-subrc <> 0.
          IF sy-msgid IS INITIAL.
            lv_msg = 'no message'.
          ELSE.
            MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_msg.
          ENDIF.
          ROLLBACK WORK.
          ev_subrc = 8. ev_message = |CTS_MANAGE: create failed: { lv_msg }|.
          EXIT.
        ENDIF.
        COMMIT WORK AND WAIT.
        lv_trkorr = ls_hdr-trkorr.
        READ TABLE lt_tasks INDEX 1 INTO ls_hdr.
        IF sy-subrc = 0.
          ls_result-task = ls_hdr-trkorr.
        ENDIF.
        APPEND |request created| TO ls_result-changed.

      " ================================================================
      WHEN 'ADD_OBJECT' OR 'CHANGE'.
        lv_trkorr = to_upper( condense( ls_in-request ) ).
        IF lv_trkorr IS INITIAL.
          ev_subrc = 4. ev_message = 'CTS_MANAGE: request required'.
          EXIT.
        ENDIF.

        " ---- lock first: the request is read and checked under the lock, so
        "      nobody can release or hand it over between the checks and the write
        CLEAR: sy-msgid, sy-msgno.
        CALL FUNCTION 'CTS_LOCK_TRKORR'
          EXPORTING  iv_trkorr = lv_trkorr
          EXCEPTIONS OTHERS    = 1.
        IF sy-subrc <> 0.
          IF sy-msgid IS INITIAL.
            lv_msg = 'no message'.
          ELSE.
            MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_msg.
          ENDIF.
          ev_subrc = 8. ev_message = |CTS_MANAGE: { lv_trkorr } cannot be locked: { lv_msg }|.
          EXIT.
        ENDIF.
        lv_locked = abap_true.

        SELECT SINGLE * FROM e070 INTO ls_e070 WHERE trkorr = lv_trkorr.
        IF sy-subrc <> 0.
          ev_subrc = 4. ev_message = |CTS_MANAGE: request { lv_trkorr } not found|.
          EXIT.
        ENDIF.
        IF ls_e070-strkorr IS NOT INITIAL.
          ev_subrc = 4. ev_message = |CTS_MANAGE: { lv_trkorr } is a task of { ls_e070-strkorr } - give the request|.
          EXIT.
        ENDIF.
        IF ls_e070-trfunction <> 'K' AND ls_e070-trfunction <> 'W'.
          ev_subrc = 4. ev_message = |CTS_MANAGE: { lv_trkorr } is of type { ls_e070-trfunction } - workbench / customizing requests only|.
          EXIT.
        ENDIF.
        IF ls_e070-trstatus <> 'D'.
          ev_subrc = 4. ev_message = |CTS_MANAGE: { lv_trkorr } is not modifiable (status { ls_e070-trstatus })|.
          EXIT.
        ENDIF.
        IF ls_e070-as4user <> sy-uname.
          ev_subrc = 4. ev_message = |CTS_MANAGE: { lv_trkorr } belongs to { ls_e070-as4user } - own requests only|.
          EXIT.
        ENDIF.
        lv_owned = abap_true.
        " change authority of the request type (S_TRANSPRT: TTYPE DTRA workbench / CUST customizing, ACTVT 02)
        IF ls_e070-trfunction = 'W'.
          lv_ttype = 'CUST'.
        ELSE.
          lv_ttype = 'DTRA'.
        ENDIF.
        AUTHORITY-CHECK OBJECT 'S_TRANSPRT'
          ID 'TTYPE' FIELD lv_ttype
          ID 'ACTVT' FIELD '02'.
        IF sy-subrc <> 0.
          ev_subrc = 4. ev_message = |CTS_MANAGE: no change authorization (S_TRANSPRT 02, { lv_ttype }) for { lv_trkorr }|.
          EXIT.
        ENDIF.
        ls_hdr-trkorr = lv_trkorr.
        CLEAR: sy-msgid, sy-msgno.
        CALL FUNCTION 'TRINT_READ_REQUEST_HEADER'
          EXPORTING  iv_read_e070  = 'X'
                     iv_read_e07t  = 'X'
                     iv_read_e070c = 'X'
          CHANGING   cs_request    = ls_hdr
          EXCEPTIONS OTHERS        = 1.
        IF sy-subrc <> 0.
          ev_subrc = 8. ev_message = |CTS_MANAGE: header of { lv_trkorr } not readable|.
          EXIT.
        ENDIF.
        CLEAR: sy-msgid, sy-msgno.
        CALL FUNCTION 'TRINT_CHECK_REQUEST_CHANGEABLE'
          EXPORTING  is_request_header = ls_hdr
          EXCEPTIONS OTHERS            = 1.
        IF sy-subrc <> 0.
          IF sy-msgid IS INITIAL.
            lv_msg = 'no message'.
          ELSE.
            MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_msg.
          ENDIF.
          ev_subrc = 4. ev_message = |CTS_MANAGE: { lv_trkorr } is not changeable: { lv_msg }|.
          EXIT.
        ENDIF.

        " ---- validate every change before the first write --------------
        IF lv_action = 'ADD_OBJECT'.
          IF ls_in-objects IS INITIAL OR lines( ls_in-objects ) > 50.
            ev_subrc = 4. ev_message = 'CTS_MANAGE: 1 to 50 objects required'.
            EXIT.
          ENDIF.
          LOOP AT ls_in-objects ASSIGNING <ls_obj>.
            IF strlen( condense( <ls_obj>-object ) ) > 4 OR strlen( condense( <ls_obj>-obj_name ) ) > 120.
              ev_subrc = 4. ev_message = |CTS_MANAGE: object { <ls_obj>-object } { <ls_obj>-obj_name } refused - type at most 4, name at most 120 characters|.
              EXIT.
            ENDIF.
            CLEAR ls_obj.
            ls_obj-pgmid    = to_upper( condense( <ls_obj>-pgmid ) ).
            ls_obj-object   = to_upper( condense( <ls_obj>-object ) ).
            ls_obj-obj_name = to_upper( condense( <ls_obj>-obj_name ) ).
            IF ( ls_obj-pgmid <> 'R3TR' AND ls_obj-pgmid <> 'LIMU' ) OR ls_obj-object IS INITIAL
               OR ls_obj-obj_name IS INITIAL
               OR ( ls_obj-obj_name(1) <> 'Z' AND ls_obj-obj_name(1) <> 'Y' ).
              ev_subrc = 4. ev_message = |CTS_MANAGE: object { <ls_obj>-pgmid } { <ls_obj>-object } { <ls_obj>-obj_name } refused - R3TR / LIMU, Z / Y names only|.
              EXIT.
            ENDIF.
            IF ls_obj-pgmid = 'R3TR'.
              lv_objname = ls_obj-obj_name.
              SELECT SINGLE obj_name FROM tadir INTO lv_objname
                WHERE pgmid = 'R3TR' AND object = ls_obj-object AND obj_name = lv_objname.
              IF sy-subrc <> 0.
                ev_subrc = 4. ev_message = |CTS_MANAGE: R3TR { ls_obj-object } { ls_obj-obj_name } not found in TADIR|.
                EXIT.
              ENDIF.
            ENDIF.
            APPEND ls_obj TO lt_obj.
          ENDLOOP.
          IF ev_subrc <> 0. EXIT. ENDIF.
        ELSE.
          " target: empty = unchanged, "-" / LOCAL = local request, else a checked target
          lv_target = to_upper( condense( ls_in-target ) ).
          IF lv_target = '-' OR lv_target = 'LOCAL'.
            CLEAR lv_target.
            lv_target_set = abap_true.
          ELSEIF lv_target IS NOT INITIAL.
            lv_target_set = abap_true.
            CLEAR: sy-msgid, sy-msgno.
            CALL FUNCTION 'TR_CHECK_TRANSPORT_TARGET'
              EXPORTING  iv_target = lv_target
              EXCEPTIONS OTHERS    = 1.
            IF sy-subrc <> 0.
              IF sy-msgid IS INITIAL.
                lv_msg = 'no message'.
              ELSE.
                MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_msg.
              ENDIF.
              ev_subrc = 4. ev_message = |CTS_MANAGE: target { lv_target } refused: { lv_msg }|.
              EXIT.
            ENDIF.
          ENDIF.
          IF lv_target_set = abap_true.
            " the standard header check with the new target (a customizing request keeps its target rules)
            ls_hdr_new = ls_hdr.
            ls_hdr_new-tarsystem = lv_target.
            CLEAR sy-msgid.
            CALL FUNCTION 'TR_REQ_CHECK_HEADER'
              EXPORTING  is_request_header   = ls_hdr_new
                         iv_check_for_release = space
                         iv_check_text        = space
                         iv_check_client      = space
              EXCEPTIONS OTHERS              = 1.
            IF sy-subrc <> 0.
              IF sy-msgid IS INITIAL.
                lv_msg = 'no message'.
              ELSE.
                MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_msg.
              ENDIF.
              ev_subrc = 4. ev_message = |CTS_MANAGE: target of { lv_trkorr } refused: { lv_msg }|.
              EXIT.
            ENDIF.
          ENDIF.
          lv_desc = condense( ls_in-description ).
          IF strlen( lv_desc ) > 60.
            ev_subrc = 4. ev_message = 'CTS_MANAGE: description at most 60 characters'.
            EXIT.
          ENDIF.
          " owner: at most 12 characters (a longer name would be cut to another user)
          lv_owner_in = to_upper( condense( ls_in-owner ) ).
          IF strlen( lv_owner_in ) > 12.
            ev_subrc = 4. ev_message = |CTS_MANAGE: user name { ls_in-owner } is longer than 12 characters|.
            EXIT.
          ENDIF.
          IF lv_owner_in IS NOT INITIAL AND lv_owner_in <> sy-uname.
            lv_owner = lv_owner_in.
            SELECT SINGLE bname FROM usr02 INTO lv_owner WHERE bname = lv_owner.
            IF sy-subrc <> 0.
              ev_subrc = 4. ev_message = |CTS_MANAGE: user { ls_in-owner } does not exist|.
              EXIT.
            ENDIF.
          ENDIF.
          IF lv_owner IS NOT INITIAL.
            " TR_CHANGE_USERNAME refuses without CHUS (or ASSG on an own request) and when the new owner
            " cannot display requests: check that now, not after the description / target are committed
            CLEAR: sy-msgid, sy-msgno.
            CALL FUNCTION 'TR_AUTHORITY_CHECK_TRFUNCTION'
              EXPORTING  iv_trfunction = ls_e070-trfunction
                         iv_activity   = 'CHUS'
              EXCEPTIONS OTHERS        = 1.
            IF sy-subrc <> 0.
              CLEAR: sy-msgid, sy-msgno.
              CALL FUNCTION 'TR_AUTHORITY_CHECK_TRFUNCTION'
                EXPORTING  iv_trfunction = ls_e070-trfunction
                           iv_activity   = 'ASSG'
                EXCEPTIONS OTHERS        = 1.
            ENDIF.
            IF sy-subrc = 0.
              CLEAR: sy-msgid, sy-msgno.
              CALL FUNCTION 'TR_AUTHORITY_CHECK_TRFUNCTION'
                EXPORTING  iv_trfunction = ls_e070-trfunction
                           iv_activity   = 'SHOW'
                           iv_user       = lv_owner
                EXCEPTIONS OTHERS        = 1.
            ENDIF.
            IF sy-subrc <> 0.
              lv_msg = |no authorization to hand { lv_trkorr } to { lv_owner }|.
              IF sy-msgid IS NOT INITIAL.
                MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno
                        WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_msg.
              ENDIF.
              ev_subrc = 4. ev_message = |CTS_MANAGE: owner not changed, nothing was changed: { lv_msg }|.
              EXIT.
            ENDIF.
          ENDIF.
          IF lv_target_set = abap_true AND lv_target IS INITIAL.
            " a local request exports nothing at release: do not strand objects already recorded
            SELECT SINGLE trkorr FROM e071 INTO lv_found
              WHERE trkorr IN ( SELECT trkorr FROM e070 WHERE trkorr = lv_trkorr OR strkorr = lv_trkorr ).
            IF sy-subrc = 0.
              ev_subrc = 4. ev_message = |CTS_MANAGE: { lv_trkorr } holds objects - its target cannot be set to LOCAL, nothing was changed|.
              EXIT.
            ENDIF.
          ENDIF.
          IF lv_desc IS INITIAL AND lv_target_set = abap_false AND lv_owner IS INITIAL.
            ev_subrc = 4. ev_message = 'CTS_MANAGE: nothing to change (description, target, owner)'.
            EXIT.
          ENDIF.
        ENDIF.

        IF lv_action = 'ADD_OBJECT'.
          CLEAR: sy-msgid, sy-msgno.
          CALL FUNCTION 'TR_RECORD_OBJ_CHANGE_TO_REQ'
            EXPORTING  iv_request     = lv_trkorr
                       it_objects     = lt_obj
            IMPORTING  ev_no_recording = lv_norec
            EXCEPTIONS cancel         = 1
                       error_message  = 9
                       OTHERS     = 2.
          IF sy-subrc <> 0.
            IF sy-msgid IS INITIAL.
              lv_msg = 'no message'.
            ELSE.
              MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_msg.
            ENDIF.
            ROLLBACK WORK.
            ev_subrc = 8. ev_message = |CTS_MANAGE: recording objects on { lv_trkorr } failed: { lv_msg }|.
            EXIT.
          ENDIF.
          COMMIT WORK AND WAIT.
          LOOP AT lt_obj INTO ls_obj.
            SELECT SINGLE trkorr FROM e071 INTO lv_found
              WHERE pgmid = ls_obj-pgmid AND object = ls_obj-object AND obj_name = ls_obj-obj_name
                AND trkorr IN ( SELECT trkorr FROM e070 WHERE trkorr = lv_trkorr OR strkorr = lv_trkorr ).
            IF sy-subrc = 0.
              APPEND |{ ls_obj-pgmid } { ls_obj-object } { ls_obj-obj_name }| TO ls_result-added.
            ELSE.
              ev_subrc = 8.
              ev_message = |{ ev_message } { ls_obj-object } { ls_obj-obj_name } not on { lv_trkorr } after the call ({ COND string( WHEN lv_norec = 'X' THEN 'needs no recording, e.g. a local package' ELSE 'locked in another request?' ) });|.
            ENDIF.
          ENDLOOP.
        ELSE.
          " target and description in one unit of work: the first failure rolls both back.
          " ls_e070 was read under the lock above, so the whole-row update changes only TARSYSTEM.
          IF lv_target_set = abap_true.
            ls_e070-tarsystem = lv_target.
            CLEAR: sy-msgid, sy-msgno.
            CALL FUNCTION 'TRINT_UPDATE_COMM_HEADER'
              EXPORTING  wi_e070     = ls_e070
                         wi_sel_e070 = 'X'
              EXCEPTIONS error_message = 9
                         OTHERS      = 1.
            IF sy-subrc <> 0.
              ROLLBACK WORK.
              ev_subrc = 8. ev_message = |CTS_MANAGE: target of { lv_trkorr } not changed - nothing was changed|.
              EXIT.
            ENDIF.
          ENDIF.
          IF lv_desc IS NOT INITIAL.
            SELECT SINGLE * FROM e07t INTO ls_e07t WHERE trkorr = lv_trkorr.
            ls_e07t-trkorr  = lv_trkorr.
            ls_e07t-as4text = lv_desc.
            CLEAR: sy-msgid, sy-msgno.
            CALL FUNCTION 'TRINT_UPDATE_COMM_HEADER'
              EXPORTING  wi_e07t     = ls_e07t
                         wi_sel_e07t = 'X'
              EXCEPTIONS error_message = 9
                         OTHERS      = 1.
            IF sy-subrc <> 0.
              ROLLBACK WORK.
              ev_subrc = 8. ev_message = |CTS_MANAGE: description of { lv_trkorr } not changed - nothing was changed|.
              EXIT.
            ENDIF.
          ENDIF.
          COMMIT WORK AND WAIT.
          IF lv_target_set = abap_true. APPEND |target| TO ls_result-changed. ENDIF.
          IF lv_desc IS NOT INITIAL.    APPEND |description| TO ls_result-changed. ENDIF.
        ENDIF.

      WHEN OTHERS.
        ev_subrc = 4. ev_message = |CTS_MANAGE: unknown action { iv_action } (CREATE, ADD_OBJECT, CHANGE)|.
    ENDCASE.

  ENDDO.

  IF lv_locked = abap_true.
    CALL FUNCTION 'CTS_UNLOCK_TRKORR'
      EXPORTING  iv_trkorr = lv_trkorr
      EXCEPTIONS OTHERS    = 0.
  ENDIF.

  " ---- owner last: after it the request is no longer the caller's ------
  IF ev_subrc = 0 AND lv_action = 'CHANGE' AND lv_owner IS NOT INITIAL.
    " the commit above released the lock: lock again, then make sure the request is still the
    " caller's and open before it is handed over
    CLEAR: sy-msgid, sy-msgno.
    CALL FUNCTION 'CTS_LOCK_TRKORR'
      EXPORTING  iv_trkorr = lv_trkorr
      EXCEPTIONS OTHERS    = 1.
    IF sy-subrc <> 0.
      ev_subrc = 8. ev_message = |CTS_MANAGE: { lv_trkorr } cannot be locked for the owner change - owner not changed|.
    ELSE.
      SELECT SINGLE as4user trstatus FROM e070 INTO (lv_cur_user, lv_cur_status) WHERE trkorr = lv_trkorr.
      IF sy-subrc <> 0 OR lv_cur_user <> sy-uname OR lv_cur_status <> 'D'.
        ev_subrc = 8. ev_message = |CTS_MANAGE: { lv_trkorr } changed hands before the owner change - owner not changed|.
      ELSE.
        CLEAR: sy-msgid, sy-msgno.
        CALL FUNCTION 'TR_CHANGE_USERNAME'
          EXPORTING  wi_dialog = space
                     wi_trkorr = lv_trkorr
                     wi_user   = lv_owner
          EXCEPTIONS error_message = 9
                     OTHERS    = 1.
        IF sy-subrc <> 0.
          IF sy-msgid IS INITIAL.
            lv_msg = 'no message'.
          ELSE.
            MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_msg.
          ENDIF.
          ROLLBACK WORK.
          ev_subrc = 8. ev_message = |CTS_MANAGE: owner of { lv_trkorr } not changed: { lv_msg }|.
        ELSE.
          COMMIT WORK AND WAIT.
          APPEND |owner| TO ls_result-changed.
        ENDIF.
      ENDIF.
      CALL FUNCTION 'CTS_UNLOCK_TRKORR'
        EXPORTING  iv_trkorr = lv_trkorr
        EXCEPTIONS OTHERS    = 0.
    ENDIF.
    IF ev_subrc <> 0 AND ls_result-changed IS NOT INITIAL.
      ev_message = |{ ev_message } (already changed and committed: description / target)|.
    ENDIF.
  ENDIF.

  " ---- read back what the system holds now ----------------------------
  IF lv_trkorr IS NOT INITIAL AND ( ( lv_action = 'CREATE' AND ev_subrc = 0 ) OR lv_owned = abap_true ).
    SELECT SINGLE * FROM e070 INTO ls_e070 WHERE trkorr = lv_trkorr.
    IF sy-subrc = 0.
      SELECT SINGLE as4text FROM e07t INTO lv_text WHERE trkorr = lv_trkorr AND langu = sy-langu.
      IF sy-subrc <> 0.
        SELECT as4text FROM e07t INTO lv_text UP TO 1 ROWS WHERE trkorr = lv_trkorr.
        ENDSELECT.
      ENDIF.
      SELECT SINGLE client FROM e070c INTO ls_result-client WHERE trkorr = lv_trkorr.
      ls_result-request     = ls_e070-trkorr.
      ls_result-type        = ls_e070-trfunction.
      ls_result-status      = ls_e070-trstatus.
      ls_result-owner       = ls_e070-as4user.
      ls_result-target      = ls_e070-tarsystem.
      ls_result-description = lv_text.
    ELSEIF lv_action = 'CREATE' AND ev_subrc = 0.
      ev_subrc = 8. ev_message = |CTS_MANAGE: { lv_trkorr } not found in E070 after the commit|.
    ENDIF.
  ENDIF.

  ev_result = /ui2/cl_json=>serialize( data = ls_result compress = abap_false pretty_name = /ui2/cl_json=>pretty_mode-low_case ).
  IF ev_subrc = 0 AND ev_message IS INITIAL.
    ev_message = |CTS_MANAGE { lv_action } ok: { ls_result-request }|.
  ENDIF.
ENDFUNCTION.
