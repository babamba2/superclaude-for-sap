FUNCTION zmcp_msag_update
  IMPORTING
    VALUE(iv_arbgb)   TYPE arbgb
    VALUE(iv_changes) TYPE string
    VALUE(iv_trkorr)  TYPE trkorr OPTIONAL
  EXPORTING
    VALUE(ev_subrc)   TYPE sysubrc
    VALUE(ev_message) TYPE string
    VALUE(ev_result)  TYPE string.

* ZMCP_MSAG_UPDATE - add, change and delete messages of a customer message
* class (SE91) the way SE91 does it: T100 / T100U rows, every touched
* message recorded on the request as LIMU MESS (RS_CORR_INSERT object
* class 'T100'), T100A last changer.
*
* Function group ZMCP_ADT_UTILS, NOT remote-enabled - ZMCP_ADT_DISPATCH
* action MSAG_UPDATE calls it (MCP tool UpdateMessageClass, for deletes and
* where the ADT message class API fails). ECC / BASIS 7.40+ (/UI2/CL_JSON).
* WRITES to the repository - DEV systems only.
*
* IV_CHANGES JSON {"upserts":[{"number":"001","text":"...","self_explanatory":"X|-|"}],
*                  "deletes":["002"]}
*   self_explanatory: X = self-explanatory, - = not, empty = as before
*   (a new message: self-explanatory).
* Texts are written in the master language of the class (T100A).
*
* Guards (all checked before anything is written - all or nothing; the class is
* locked before the changes are checked):
*   development-type client (T000-CCCATEGORY C / D / E, as the render helpers);
*   Z / Y class that exists; S_DEVELOP 02 on the package; numbers 000-999,
*   texts 1-73 characters; a message to delete exists and has no long
*   text (DOKIL NA with TXTLINES > 0) - its long text is deleted in SE91;
*   the empty self-explanatory header SE91 keeps is deleted with it; local package ($)
*   records nothing, any other package needs IV_TRKORR.
*
* EV_RESULT  {"message_class","package","master_language","korrnum","local",
*             "added":[],"changed":[],"deleted":[]}
* EV_SUBRC   0 ok, 4 refused / not found, 8 error (lock, request)

  TYPES: BEGIN OF ty_upsert,
           number           TYPE string,
           text             TYPE string,
           self_explanatory TYPE string,
         END OF ty_upsert,
         ty_upserts TYPE STANDARD TABLE OF ty_upsert WITH DEFAULT KEY,
         ty_numbers TYPE STANDARD TABLE OF string WITH DEFAULT KEY,
         BEGIN OF ty_input,
           upserts TYPE ty_upserts,
           deletes TYPE ty_numbers,
         END OF ty_input,
         BEGIN OF ty_result,
           message_class   TYPE string,
           package         TYPE string,
           master_language TYPE string,
           korrnum         TYPE string,
           local           TYPE abap_bool,
           added           TYPE ty_numbers,
           changed         TYPE ty_numbers,
           deleted         TYPE ty_numbers,
         END OF ty_result,
         BEGIN OF ty_work,
           msgnr  TYPE msgnr,
           text   TYPE natxt,
           selfd  TYPE string,
           delete TYPE abap_bool,
           exists TYPE abap_bool,
         END OF ty_work.

  DATA: ls_input   TYPE ty_input,
        ls_result  TYPE ty_result,
        lt_work    TYPE STANDARD TABLE OF ty_work WITH DEFAULT KEY,
        ls_work    TYPE ty_work,
        ls_t100a   TYPE t100a,
        ls_t100    TYPE t100,
        ls_t100u   TYPE t100u,
        lv_arbgb   TYPE arbgb,
        lv_devc    TYPE devclass,
        lv_objname TYPE tadir-obj_name,
        lv_nr      TYPE string,
        lv_len     TYPE i,
        lv_key     TYPE c LENGTH 23,
        lv_docobj  TYPE dokhl-object,
        lv_korr    TYPE trkorr,
        lv_used    TYPE trkorr,
        lv_local   TYPE abap_bool,
        lv_errors  TYPE string,
        lv_cccat   TYPE t000-cccategory,
        lv_sapmsg  TYPE string.

  FIELD-SYMBOLS: <ls_up> TYPE ty_upsert,
                 <lv_del> TYPE string.

  ev_subrc = 0.
  CLEAR: ev_message, ev_result.
  ev_result = '{}'.

  " ---- class --------------------------------------------------------
  lv_arbgb = to_upper( condense( iv_arbgb ) ).
  IF lv_arbgb IS INITIAL OR ( lv_arbgb(1) <> 'Z' AND lv_arbgb(1) <> 'Y' ).
    ev_subrc = 4. ev_message = |MSAG_UPDATE: only Z / Y message classes ({ lv_arbgb })|.
    RETURN.
  ENDIF.
  SELECT SINGLE * FROM t100a INTO ls_t100a WHERE arbgb = lv_arbgb.
  IF sy-subrc <> 0.
    ev_subrc = 4. ev_message = |MSAG_UPDATE: message class { lv_arbgb } not found|.
    RETURN.
  ENDIF.
  IF ls_t100a-masterlang IS INITIAL. ls_t100a-masterlang = sy-langu. ENDIF.
  lv_objname = lv_arbgb.
  SELECT SINGLE devclass FROM tadir INTO lv_devc
    WHERE pgmid = 'R3TR' AND object = 'MSAG' AND obj_name = lv_objname.
  IF lv_devc IS INITIAL.
    ev_subrc = 4. ev_message = |MSAG_UPDATE: { lv_arbgb } has no package in TADIR|.
    RETURN.
  ENDIF.
  AUTHORITY-CHECK OBJECT 'S_DEVELOP'
    ID 'DEVCLASS' FIELD lv_devc
    ID 'OBJTYPE'  FIELD 'MSAG'
    ID 'OBJNAME'  FIELD lv_objname
    ID 'P_GROUP'  DUMMY
    ID 'ACTVT'    FIELD '02'.
  IF sy-subrc <> 0.
    ev_subrc = 4. ev_message = |MSAG_UPDATE: no change authorization (S_DEVELOP 02) for { lv_arbgb } in { lv_devc }|.
    RETURN.
  ENDIF.
  IF lv_devc(1) = '$'.
    lv_local = abap_true.
  ELSE.
    lv_korr = to_upper( condense( iv_trkorr ) ).
    IF lv_korr IS INITIAL.
      ev_subrc = 4. ev_message = |MSAG_UPDATE: transport request required - { lv_arbgb } is in package { lv_devc }|.
      RETURN.
    ENDIF.
  ENDIF.

  " ---- development-type clients only, like the render helpers: T100 is written directly,
  "      so the client role is checked here (T000-CCCATEGORY C / D / E; unreadable refused)
  SELECT SINGLE cccategory FROM t000 INTO lv_cccat WHERE mandt = sy-mandt.
  IF sy-subrc <> 0 OR ( lv_cccat <> 'C' AND lv_cccat <> 'D' AND lv_cccat <> 'E' ).
    ev_subrc = 4. ev_message = |MSAG_UPDATE: client { sy-mandt } (role "{ lv_cccat }") - development clients only|.
    RETURN.
  ENDIF.

  " ---- lock the class first (exclusive, like SE91 / ADT): what is checked below stays so ----
  CALL FUNCTION 'ENQUEUE_ES_MSGID'
    EXPORTING  arbgb          = lv_arbgb
    EXCEPTIONS foreign_lock   = 1
               system_failure = 2
               OTHERS         = 3.
  IF sy-subrc <> 0.
    ev_subrc = 8. ev_message = |MSAG_UPDATE: { lv_arbgb } is locked by { sy-msgv1 }|.
    RETURN.
  ENDIF.

  " ---- changes: validate everything before anything is written -------
  IF iv_changes IS NOT INITIAL.
    /ui2/cl_json=>deserialize( EXPORTING json = iv_changes CHANGING data = ls_input ).
  ENDIF.
  IF ls_input-upserts IS INITIAL AND ls_input-deletes IS INITIAL.
    ev_subrc = 4. ev_message = 'MSAG_UPDATE: nothing to do (no upserts, no deletes)'.
    CALL FUNCTION 'DEQUEUE_ES_MSGID' EXPORTING arbgb = lv_arbgb.
    RETURN.
  ENDIF.

  LOOP AT ls_input-upserts ASSIGNING <ls_up>.
    CLEAR ls_work.
    lv_nr = condense( <ls_up>-number ).
    IF lv_nr IS INITIAL OR lv_nr CN '0123456789' OR strlen( lv_nr ) > 3.
      lv_errors = |{ lv_errors }; bad number "{ <ls_up>-number }"|. CONTINUE.
    ENDIF.
    ls_work-msgnr = |{ CONV i( lv_nr ) WIDTH = 3 ALIGN = RIGHT PAD = '0' }|.
    lv_len = strlen( <ls_up>-text ).
    IF lv_len = 0 OR lv_len > 73.
      lv_errors = |{ lv_errors }; { ls_work-msgnr }: text must be 1-73 characters ({ lv_len })|. CONTINUE.
    ENDIF.
    READ TABLE lt_work TRANSPORTING NO FIELDS WITH KEY msgnr = ls_work-msgnr.
    IF sy-subrc = 0.
      lv_errors = |{ lv_errors }; { ls_work-msgnr } given twice|. CONTINUE.
    ENDIF.
    ls_work-text  = <ls_up>-text.
    ls_work-selfd = to_upper( condense( <ls_up>-self_explanatory ) ).
    SELECT SINGLE msgnr FROM t100 INTO ls_t100-msgnr
      WHERE sprsl = ls_t100a-masterlang AND arbgb = lv_arbgb AND msgnr = ls_work-msgnr.
    IF sy-subrc = 0. ls_work-exists = abap_true. ENDIF.
    APPEND ls_work TO lt_work.
  ENDLOOP.

  LOOP AT ls_input-deletes ASSIGNING <lv_del>.
    CLEAR ls_work.
    lv_nr = condense( <lv_del> ).
    IF lv_nr IS INITIAL OR lv_nr CN '0123456789' OR strlen( lv_nr ) > 3.
      lv_errors = |{ lv_errors }; bad number "{ <lv_del> }"|. CONTINUE.
    ENDIF.
    ls_work-msgnr  = |{ CONV i( lv_nr ) WIDTH = 3 ALIGN = RIGHT PAD = '0' }|.
    ls_work-delete = abap_true.
    READ TABLE lt_work TRANSPORTING NO FIELDS WITH KEY msgnr = ls_work-msgnr.
    IF sy-subrc = 0.
      lv_errors = |{ lv_errors }; { ls_work-msgnr } both changed and deleted, or deleted twice|. CONTINUE.
    ENDIF.
    SELECT SINGLE msgnr FROM t100 INTO ls_t100-msgnr
      WHERE arbgb = lv_arbgb AND msgnr = ls_work-msgnr.
    IF sy-subrc <> 0.
      lv_errors = |{ lv_errors }; { ls_work-msgnr } does not exist|. CONTINUE.
    ENDIF.
    CALL FUNCTION 'DOCU_OBJECT_NAME_CONCATENATE'
      EXPORTING docu_id  = 'NA'
                element  = lv_arbgb
                addition = ls_work-msgnr
      IMPORTING object   = lv_docobj
      EXCEPTIONS OTHERS  = 0.
    " a real long text has lines; SE91 also keeps an empty header (TXTLINES 0) for
    " the self-explanatory flag - that one goes with the message
    SELECT SINGLE object FROM dokil INTO lv_docobj
      WHERE id = 'NA' AND object = lv_docobj AND txtlines > 0.
    IF sy-subrc = 0.
      lv_errors = |{ lv_errors }; { ls_work-msgnr } has a long text - delete it in SE91|. CONTINUE.
    ENDIF.
    ls_work-exists = abap_true.
    APPEND ls_work TO lt_work.
  ENDLOOP.

  IF lv_errors IS NOT INITIAL.
    SHIFT lv_errors LEFT BY 2 PLACES.
    ev_subrc = 4. ev_message = |MSAG_UPDATE: nothing changed in { lv_arbgb } - { lv_errors }|.
    CALL FUNCTION 'DEQUEUE_ES_MSGID' EXPORTING arbgb = lv_arbgb.
    RETURN.
  ENDIF.

  " ---- record every touched message on the request (LIMU MESS) -------
  IF lv_local = abap_false.
    LOOP AT lt_work INTO ls_work.
      CLEAR lv_key.
      lv_key(20)    = lv_arbgb.
      lv_key+20(3)  = ls_work-msgnr.
      CLEAR: sy-msgid, lv_used.
      CALL FUNCTION 'RS_CORR_INSERT'
        EXPORTING  object                   = lv_key
                   object_class             = 'T100'
                   global_lock              = space
                   devclass                 = lv_devc
                   korrnum                  = lv_korr
                   use_korrnum_immediatedly = abap_true
                   master_language          = ls_t100a-masterlang
                   suppress_dialog          = abap_true
        IMPORTING  korrnum                  = lv_used
        EXCEPTIONS cancelled                = 1
                   permission_failure       = 2
                   unknown_objectclass      = 3
                   OTHERS                   = 4.
      IF sy-subrc <> 0.
        ev_subrc = 8.
        IF sy-msgid IS NOT INITIAL.
          MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno
            WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_sapmsg.
        ENDIF.
        ev_message = |MSAG_UPDATE: message { ls_work-msgnr } of { lv_arbgb } could not be recorded on { lv_korr } | &&
                     |(RS_CORR_INSERT sy-subrc={ ev_subrc }): { lv_sapmsg } - nothing changed. | &&
                     |The request must be modifiable and hold a task of user { sy-uname }.|.
        ROLLBACK WORK.
        CALL FUNCTION 'DEQUEUE_ES_MSGID' EXPORTING arbgb = lv_arbgb.
        RETURN.
      ENDIF.
    ENDLOOP.
    IF lv_used IS INITIAL. lv_used = lv_korr. ENDIF.
  ENDIF.

  " ---- write ---------------------------------------------------------
  LOOP AT lt_work INTO ls_work.
    IF ls_work-delete = abap_true.
      " every language, like SE91 FORM delt100. A long text with lines was refused
      " above; the empty self-explanatory headers (DOKIL NA) are deleted here. The
      " docu travels with LIMU MESS, so no separate transport entry.
      CLEAR lv_docobj.
      CALL FUNCTION 'DOCU_OBJECT_NAME_CONCATENATE'
        EXPORTING docu_id  = 'NA'
                  element  = lv_arbgb
                  addition = ls_work-msgnr
        IMPORTING object   = lv_docobj
        EXCEPTIONS OTHERS  = 0.
      CALL FUNCTION 'DOKU_DELETE_ALL'
        EXPORTING  doku_id            = 'NA'
                   doku_object        = lv_docobj
                   doku_typ           = 'E'
                   generic_use        = space
                   suppress_authority = space
                   suppress_enqueue   = space
                   suppress_transport = 'X'
        EXCEPTIONS OTHERS             = 1.
      DELETE FROM t100  WHERE arbgb = lv_arbgb AND msgnr = ls_work-msgnr.
      DELETE FROM t100u WHERE arbgb = lv_arbgb AND msgnr = ls_work-msgnr.
      DELETE FROM t100o WHERE arbgb = lv_arbgb AND msgnr = ls_work-msgnr.
      DELETE FROM t100x WHERE arbgb = lv_arbgb AND msgnr = ls_work-msgnr.
      APPEND CONV string( ls_work-msgnr ) TO ls_result-deleted.
      CONTINUE.
    ENDIF.
    CLEAR ls_t100.
    ls_t100-sprsl = ls_t100a-masterlang.
    ls_t100-arbgb = lv_arbgb.
    ls_t100-msgnr = ls_work-msgnr.
    ls_t100-text  = ls_work-text.
    MODIFY t100 FROM ls_t100.
    " T100U: last changer and the self-explanatory flag ('3' as SE91 / ADT write it)
    CLEAR ls_t100u.
    SELECT SINGLE * FROM t100u INTO ls_t100u WHERE arbgb = lv_arbgb AND msgnr = ls_work-msgnr.
    ls_t100u-arbgb = lv_arbgb.
    ls_t100u-msgnr = ls_work-msgnr.
    ls_t100u-name  = sy-uname.
    ls_t100u-datum = sy-datum.
    CASE ls_work-selfd.
      WHEN 'X' OR 'TRUE'.  ls_t100u-selfdef = '3'.
      WHEN '-' OR 'FALSE'. CLEAR ls_t100u-selfdef.
      WHEN OTHERS.
        IF ls_work-exists = abap_false. ls_t100u-selfdef = '3'. ENDIF.
    ENDCASE.
    MODIFY t100u FROM ls_t100u.
    IF ls_work-exists = abap_true.
      APPEND CONV string( ls_work-msgnr ) TO ls_result-changed.
    ELSE.
      APPEND CONV string( ls_work-msgnr ) TO ls_result-added.
    ENDIF.
  ENDLOOP.

  ls_t100a-lastuser = sy-uname.
  ls_t100a-ldate    = sy-datum.
  ls_t100a-ltime    = sy-uzeit.
  MODIFY t100a FROM ls_t100a.
  COMMIT WORK AND WAIT.
  CALL FUNCTION 'DEQUEUE_ES_MSGID' EXPORTING arbgb = lv_arbgb.

  ls_result-message_class   = lv_arbgb.
  ls_result-package         = lv_devc.
  ls_result-master_language = ls_t100a-masterlang.
  ls_result-korrnum         = lv_used.
  ls_result-local           = lv_local.
  ev_message = |MSAG_UPDATE: { lv_arbgb } - { lines( ls_result-added ) } added, | &&
               |{ lines( ls_result-changed ) } changed, { lines( ls_result-deleted ) } deleted|.
  ev_result = /ui2/cl_json=>serialize( data = ls_result pretty_name = /ui2/cl_json=>pretty_mode-low_case ).
ENDFUNCTION.
