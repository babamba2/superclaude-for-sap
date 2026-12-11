FUNCTION zmcp_adt_source_write
  IMPORTING
    VALUE(iv_params) TYPE string
  EXPORTING
    VALUE(ev_subrc) TYPE i
    VALUE(ev_message) TYPE string
    VALUE(ev_result) TYPE string.

* ZMCP_ADT_SOURCE_WRITE - saving / activating source for the OData source
* backend (EXPERIMENTAL). Reached through ZMCP_ADT_SOURCE action WRITE.
* ops: SAVE      PROG / INCL / FUNC source as inactive version
*      CHECK     syntax check of a program (proposed or saved source)
*      ACTIVATE  list of PROG / INCL / FUNC (one activation)
*      INACTIVE  inactive objects of the user
*      SNAPSHOT  hash of the CUA / screen / text pool of a program
*      GUARDED   one dispatcher / text pool write under a program lock
* Safety: Z / Y only, never a production or locked client, S_DEVELOP 02,
* ENQUEUE inside this call (always released), transport recorded outside
* $ packages, refused on another user's inactive version or when the
* caller's base (SHA-256) no longer matches. No dialogs.
* ev_subrc: 0 ok, 4 not found, 8 refused or error. Development only.

  TYPES: BEGIN OF ty_obj,
           type TYPE string,
           name TYPE string,
         END OF ty_obj.
  TYPES: BEGIN OF ty_msg,
           type TYPE string,
           text TYPE string,
           line TYPE i,
         END OF ty_msg.
  TYPES: BEGIN OF ty_target,
           type     TYPE string,
           name     TYPE trdir-name,
           func     TYPE tfdir-funcname,
           objtype  TYPE tadir-object,
           objname  TYPE tadir-obj_name,
           devclass TYPE tadir-devclass,
           masterl  TYPE tadir-masterlang,
           subc     TYPE trdir-subc,
         END OF ty_target.
  DATA: BEGIN OF ls_in,
          op          TYPE string,
          type        TYPE string,
          name        TYPE string,
          source      TYPE string,
          base_hash   TYPE string,
          transport   TYPE string,
          objects     TYPE STANDARD TABLE OF ty_obj WITH DEFAULT KEY,
          inner       TYPE string,
          inner_params TYPE string,
          kind        TYPE string,
          dynpro      TYPE string,
          language    TYPE string,
        END OF ls_in.
  DATA: BEGIN OF ls_out,
          saved     TYPE abap_bool,
          activated TYPE abap_bool,
          recorded  TYPE abap_bool,
          local     TYPE abap_bool,
          checked   TYPE abap_bool,
          korrnum   TYPE string,
          hash      TYPE string,
          data      TYPE string,
          errors    TYPE STANDARD TABLE OF ty_msg WITH DEFAULT KEY,
          warnings  TYPE STANDARD TABLE OF ty_msg WITH DEFAULT KEY,
          objects   TYPE STANDARD TABLE OF ty_obj WITH DEFAULT KEY,
        END OF ls_out.
  DATA: BEGIN OF ls_corr_out,
          korrnum TYPE string,
          local   TYPE abap_bool,
        END OF ls_corr_out.
  DATA: BEGIN OF ls_hdr,
          program TYPE string,
          screen  TYPE string,
        END OF ls_hdr.
  DATA: BEGIN OF ls_inner,
          program     TYPE string,
          dynpro_data TYPE string,
          transport   TYPE string,
          language    TYPE string,
          textpool_json TYPE string,
          dynpro      TYPE string,
        END OF ls_inner.
  DATA: lv_dynnr    TYPE sydynnr,
        lv_dynnr2   TYPE sydynnr.
  DATA: BEGIN OF ls_dyn,
          header LIKE ls_hdr,
        END OF ls_dyn.
  DATA: ls_obj      TYPE ty_obj,
        ls_msg      TYPE ty_msg,
        ls_target   TYPE ty_target,
        lt_target   TYPE STANDARD TABLE OF ty_target WITH DEFAULT KEY,
        lt_locked   TYPE STANDARD TABLE OF ty_target WITH DEFAULT KEY,
        lt_dw       TYPE STANDARD TABLE OF dwinactiv WITH DEFAULT KEY,
        lt_act      TYPE STANDARD TABLE OF dwinactiv WITH DEFAULT KEY,
        ls_dw       TYPE dwinactiv,
        ls_trdir    TYPE trdir,
        ls_t000     TYPE t000,
        lt_new      TYPE STANDARD TABLE OF string WITH DEFAULT KEY,
        lt_old      TYPE STANDARD TABLE OF string WITH DEFAULT KEY,
        lt_cmp      TYPE STANDARD TABLE OF string WITH DEFAULT KEY,
        lv_line     TYPE string,
        lv_work     TYPE string,
        lv_join     TYPE string,
        lv_hash     TYPE string,
        lv_op       TYPE string,
        lv_name     TYPE trdir-name,
        lv_pname    TYPE tfdir-pname,
        lv_number   TYPE tfdir-include,
        lv_group    TYPE trdir-name,
        lv_master   TYPE d010inc-master,
        lt_master   TYPE STANDARD TABLE OF d010inc-master WITH DEFAULT KEY,
        lv_pool     TYPE abap_bool,
        lv_tadir    TYPE tadir-obj_name,
        lv_new_head TYPE string,
        lv_old_head TYPE string,
        lv_head_ok  TYPE abap_bool,
        lv_last     TYPE string,
        lv_ends     TYPE i,
        lv_obj_type TYPE e071-object,
        lv_obj_name TYPE e071-obj_name,
        lv_devclass TYPE tadir-devclass,
        lv_actvt    TYPE c LENGTH 2,
        lv_write    TYPE abap_bool,
        lv_chkmsg   TYPE string,
        lv_chkline  TYPE i,
        lv_chkword  TYPE string,
        lv_dwname   TYPE string,
        lv_dwuse    TYPE abap_bool,
        lv_korrnum  TYPE trkorr,
        lv_used     TYPE trkorr,
        lv_class    TYPE e071-object,
        lv_sapmsg   TYPE string,
        lv_idx      TYPE i,
        lv_pattern  TYPE string,
        lv_pending  TYPE string,
        lv_left     TYPE string,
        lv_retry    TYPE abap_bool,
        lv_tpprog   TYPE syrepid,
        lv_tplang   TYPE sy-langu,
        lv_prog40   TYPE c LENGTH 40,
        lv_lang     TYPE sy-langu,
        lx_root     TYPE REF TO cx_root.

  CLEAR: ev_subrc, ev_message, ev_result.
  /ui2/cl_json=>deserialize( EXPORTING json = iv_params CHANGING data = ls_in ).
  lv_op = to_upper( ls_in-op ).
  TRANSLATE: ls_in-type TO UPPER CASE, ls_in-name TO UPPER CASE,
             ls_in-transport TO UPPER CASE, ls_in-inner TO UPPER CASE,
             ls_in-kind TO UPPER CASE.

  TRY.
      DO 1 TIMES.

*       ---------------- which objects, read or write ------------------
        CASE lv_op.
          WHEN 'SAVE'.
            CLEAR ls_in-objects.
            ls_obj-type = ls_in-type.
            ls_obj-name = ls_in-name.
            APPEND ls_obj TO ls_in-objects.
            lv_write = abap_true.
          WHEN 'ACTIVATE'.
            lv_write = abap_true.
          WHEN 'GUARDED'.
            CLEAR ls_in-objects.
            ls_obj-type = 'SCREENPROG'.
            ls_obj-name = ls_in-name.
            APPEND ls_obj TO ls_in-objects.
            lv_write = abap_true.
          WHEN 'CHECK'.
            CLEAR ls_in-objects.
            ls_obj-type = ls_in-type.
            ls_obj-name = ls_in-name.
            APPEND ls_obj TO ls_in-objects.
          WHEN 'SNAPSHOT'.
            CLEAR ls_in-objects.
            ls_obj-type = 'SCREENPROG'.
            ls_obj-name = ls_in-name.
            APPEND ls_obj TO ls_in-objects.
          WHEN 'INACTIVE'.
            CLEAR ls_in-objects.
          WHEN OTHERS.
            ev_subrc = 8.
            ev_message = |Unknown write op: { ls_in-op }|.
            EXIT.
        ENDCASE.

        IF lv_write = abap_true.
          SELECT SINGLE * FROM t000 INTO ls_t000 WHERE mandt = sy-mandt.
          IF sy-subrc <> 0 OR ls_t000-cccategory = 'P' OR ls_t000-cccoractiv = '2'
             OR ls_t000-ccnocliind = '2' OR ls_t000-ccnocliind = '3'.
            ev_subrc = 8.
            ev_message = 'Writes are refused: production or locked client (SCC4)'.
            EXIT.
          ENDIF.
          IF ls_in-objects IS INITIAL.
            ev_subrc = 8.
            ev_message = 'No object given'.
            EXIT.
          ENDIF.
          lv_actvt = '02'.
        ELSE.
          lv_actvt = '03'.
        ENDIF.

*       ---------------- resolve and authorize every object ------------
        LOOP AT ls_in-objects INTO ls_obj.
          CLEAR: ls_target, ls_trdir, lv_master, lv_devclass.
          TRANSLATE: ls_obj-type TO UPPER CASE, ls_obj-name TO UPPER CASE.
          ls_target-type = ls_obj-type.
          IF ls_obj-name IS INITIAL OR ls_obj-name CA '=*% '
             OR strlen( ls_obj-name ) > 40.
            ev_subrc = 8.
            ev_message = |Invalid object name '{ ls_obj-name }'|.
            EXIT.
          ENDIF.
          lv_pool = abap_false.
          IF ls_obj-type = 'SCREENPROG' AND lv_op <> 'GUARDED' AND lv_op <> 'SNAPSHOT'.
            ev_subrc = 8.
            ev_message = |Unsupported type { ls_obj-type } (PROG, INCL, FUNC only)|.
            EXIT.
          ENDIF.
          CASE ls_obj-type.
            WHEN 'FUNC'.
              IF strlen( ls_obj-name ) > 30.
                ev_subrc = 4.
                ev_message = |FUNC { ls_obj-name } not found|.
                EXIT.
              ENDIF.
              ls_target-func = ls_obj-name.
              SELECT SINGLE pname include FROM tfdir INTO (lv_pname, lv_number)
                WHERE funcname = ls_target-func.
              IF sy-subrc <> 0 OR lv_pname(4) <> 'SAPL'.
                ev_subrc = 4.
                ev_message = |FUNC { ls_obj-name } not found (or in a namespace)|.
                EXIT.
              ENDIF.
              lv_group = lv_pname+4.
              CONCATENATE 'L' lv_group 'U' lv_number INTO ls_target-name.
              ls_target-objtype = 'FUGR'.
              ls_target-objname = lv_group.
            WHEN 'PROG' OR 'INCL' OR 'SCREENPROG'.
              ls_target-name = ls_obj-name.
              SELECT SINGLE * FROM trdir INTO ls_trdir WHERE name = ls_target-name.
              IF sy-subrc <> 0
                 OR ( ls_obj-type = 'INCL' AND ls_trdir-subc <> 'I' )
                 OR ( ls_obj-type = 'PROG' AND ls_trdir-subc <> '1'
                      AND ls_trdir-subc <> 'M' AND ls_trdir-subc <> 'S' ).
                ev_subrc = 4.
                ev_message = |{ ls_obj-type } { ls_obj-name } not found as that program type|.
                EXIT.
              ENDIF.
              ls_target-objtype = 'PROG'.
              ls_target-objname = ls_target-name.
*             function group main program and its includes
              IF ls_target-name CP 'SAPL*'.
                ls_target-objtype = 'FUGR'.
                ls_target-objname = ls_target-name+4.
              ELSEIF ls_obj-type = 'INCL' AND ls_target-name(1) = 'L'.
                SELECT master FROM d010inc INTO lv_master UP TO 1 ROWS
                  WHERE include = ls_target-name AND master LIKE 'SAPL%'
                  ORDER BY PRIMARY KEY.
                ENDSELECT.
                IF sy-subrc = 0.
                  ls_target-objtype = 'FUGR'.
                  ls_target-objname = lv_master+4.
                ENDIF.
*               FM sources and the generated UXX are not plain includes
                IF ls_target-objtype = 'FUGR'.
                  CONCATENATE 'SAPL' ls_target-objname INTO lv_pname.
                  lv_work = ls_target-name.
                  lv_idx = strlen( lv_work ) - 3.
                  IF lv_idx > 0 AND lv_work+lv_idx(1) = 'U'.
                    lv_idx = lv_idx + 1.
                    lv_work = lv_work+lv_idx(2).
                    IF lv_work = 'XX'.
                      ev_subrc = 8.
                      ev_message = |{ ls_obj-name } is a generated include|.
                      EXIT.
                    ELSEIF lv_work CO '0123456789'.
                      lv_number = lv_work.
                      SELECT SINGLE funcname FROM tfdir INTO ls_target-func
                        WHERE pname = lv_pname AND include = lv_number.
                      IF sy-subrc = 0.
                        ev_subrc = 8.
                        ev_message = |{ ls_obj-name } holds function module { ls_target-func }: use UpdateFunctionModule|.
                        EXIT.
                      ENDIF.
                    ENDIF.
                  ENDIF.
                ENDIF.
              ENDIF.
            WHEN OTHERS.
              ev_subrc = 8.
              ev_message = |Unsupported type { ls_obj-type } (PROG, INCL, FUNC only)|.
              EXIT.
          ENDCASE.

*         module-pool include: every owning program must be SAPMZ / SAPMY
          IF ls_obj-type = 'INCL' AND ( ls_target-name(2) = 'MZ' OR ls_target-name(2) = 'MY' ).
            CLEAR: lt_master, lv_master.
            SELECT master FROM d010inc INTO TABLE lt_master
              WHERE include = ls_target-name.
            LOOP AT lt_master INTO lv_master.
              IF lv_master CP 'SAPMZ*' OR lv_master CP 'SAPMY*'.
                lv_pool = abap_true.
              ELSE.
                lv_pool = abap_false.
                EXIT.
              ENDIF.
            ENDLOOP.
*           no TADIR entry of its own: take the owning program's
            IF lv_pool = abap_true.
              SELECT SINGLE obj_name FROM tadir INTO lv_tadir
                WHERE pgmid = 'R3TR' AND object = 'PROG'
                  AND obj_name = ls_target-objname.
              IF sy-subrc <> 0.
                ls_target-objname = lv_master.
              ENDIF.
            ENDIF.
          ENDIF.

*         customer objects only
          IF ls_target-objname IS INITIAL
             OR NOT ( lv_pool = abap_true
                      OR ls_target-objname(1) = 'Z' OR ls_target-objname(1) = 'Y'
                      OR ( ls_target-objtype = 'PROG' AND
                           ( ls_target-objname CP 'SAPMZ*' OR ls_target-objname CP 'SAPMY*' ) ) ).
            ev_subrc = 8.
            ev_message = |Only Z / Y objects may be accessed, not { ls_obj-name }|.
            EXIT.
          ENDIF.
          SELECT SINGLE devclass masterlang FROM tadir
            INTO (ls_target-devclass, ls_target-masterl)
            WHERE pgmid = 'R3TR' AND object = ls_target-objtype
              AND obj_name = ls_target-objname.
          IF sy-subrc <> 0 OR ls_target-devclass IS INITIAL.
            ev_subrc = 8.
            ev_message = |{ ls_obj-name } has no package entry (TADIR)|.
            EXIT.
          ENDIF.
          IF ls_trdir IS INITIAL.
            SELECT SINGLE * FROM trdir INTO ls_trdir WHERE name = ls_target-name.
          ENDIF.
          ls_target-subc = ls_trdir-subc.
          AUTHORITY-CHECK OBJECT 'S_DEVELOP'
            ID 'DEVCLASS' FIELD ls_target-devclass
            ID 'OBJTYPE' FIELD ls_target-objtype
            ID 'OBJNAME' FIELD ls_target-objname
            ID 'P_GROUP' DUMMY
            ID 'ACTVT' FIELD lv_actvt.
          IF sy-subrc <> 0.
            ev_subrc = 8.
            ev_message = |No authorization (S_DEVELOP { lv_actvt }) for { ls_obj-name }|.
            EXIT.
          ENDIF.
          APPEND ls_target TO lt_target.
        ENDLOOP.
        IF ev_subrc <> 0.
          EXIT.
        ENDIF.

*       ---------------- lock -----------------------------------------
        IF lv_write = abap_true.
          LOOP AT lt_target INTO ls_target.
            CALL FUNCTION 'ENQUEUE_ESRDIRE'
              EXPORTING
                mode_trdir     = 'E'
                name           = ls_target-name
                _scope         = '1'
              EXCEPTIONS
                foreign_lock   = 1
                system_failure = 2
                OTHERS         = 3.
            IF sy-subrc <> 0.
              ev_subrc = 8.
              ev_message = |{ ls_target-name } is locked by { sy-msgv1 } (or the lock failed). Nothing changed|.
              EXIT.
            ENDIF.
            IF ls_target-type = 'FUNC'.
              CALL FUNCTION 'ENQUEUE_ESFUNCTION'
                EXPORTING
                  mode_tfdir     = 'E'
                  funcname       = ls_target-func
                  _scope         = '1'
                EXCEPTIONS
                  foreign_lock   = 1
                  system_failure = 2
                  OTHERS         = 3.
              IF sy-subrc <> 0.
                ev_subrc = 8.
                ev_message = |{ ls_target-func } is locked by { sy-msgv1 } (or the lock failed). Nothing changed|.
                CALL FUNCTION 'DEQUEUE_ESRDIRE'
                  EXPORTING
                    mode_trdir = 'E'
                    name       = ls_target-name
                    _scope     = '1'.
                EXIT.
              ENDIF.
            ENDIF.
            APPEND ls_target TO lt_locked.
          ENDLOOP.
          IF ev_subrc <> 0.
            EXIT.
          ENDIF.

        ENDIF.

*       ---------------- inactive object list --------------------------
        SELECT * FROM dwinactiv INTO TABLE lt_dw
          WHERE object IN ('REPS', 'REPT', 'CUAD', 'DYNP', 'FUNC').

        IF lv_op = 'INACTIVE'.
          LOOP AT lt_dw INTO ls_dw WHERE uname = sy-uname.
            CLEAR ls_obj.
            ls_obj-name = ls_dw-obj_name.
            CASE ls_dw-object.
              WHEN 'FUNC'.
                ls_obj-type = 'FUGR/FF'.
              WHEN 'REPS'.
                lv_name = ls_dw-obj_name.
                SELECT SINGLE subc FROM trdir INTO ls_trdir-subc WHERE name = lv_name.
                IF sy-subrc = 0 AND ls_trdir-subc = 'I'.
                  ls_obj-type = 'PROG/I'.
*                 the source of a function module is listed under the FM
                  lv_work = lv_name.
                  lv_idx = strlen( lv_work ) - 3.
                  IF lv_idx > 0 AND lv_work+lv_idx(1) = 'U'.
                    lv_idx = lv_idx + 1.
                    lv_work = lv_work+lv_idx(2).
                    SELECT master FROM d010inc INTO lv_master UP TO 1 ROWS
                      WHERE include = lv_name AND master LIKE 'SAPL%'
                      ORDER BY PRIMARY KEY.
                    ENDSELECT.
                    IF sy-subrc = 0 AND lv_work CO '0123456789'.
                      lv_number = lv_work.
                      SELECT SINGLE funcname FROM tfdir INTO ls_target-func
                        WHERE pname = lv_master AND include = lv_number.
                      IF sy-subrc = 0.
                        ls_obj-type = 'FUGR/FF'.
                        ls_obj-name = ls_target-func.
                      ENDIF.
                    ENDIF.
                  ENDIF.
                ELSE.
                  ls_obj-type = 'PROG/P'.
                ENDIF.
              WHEN OTHERS.
                ls_obj-type = ls_dw-object.
            ENDCASE.
            APPEND ls_obj TO ls_out-objects.
          ENDLOOP.
          SORT ls_out-objects BY type name.
          DELETE ADJACENT DUPLICATES FROM ls_out-objects COMPARING type name.
          EXIT.
        ENDIF.

*       ------------ another user's inactive version ----------------
        IF lv_write = abap_true.
          LOOP AT lt_target INTO ls_target.
            LOOP AT lt_dw INTO ls_dw WHERE uname <> sy-uname.
              lv_prog40 = ls_dw-obj_name.
              IF ( ls_dw-obj_name = ls_target-name AND ls_dw-object <> 'FUNC' )
                 OR ( ls_dw-object = 'FUNC' AND ls_dw-obj_name = ls_target-func )
                 OR ( ls_dw-object = 'DYNP' AND lv_prog40 = ls_target-name ).
                ev_subrc = 8.
                ev_message = |{ ls_target-name }: { ls_dw-uname } has an inactive version. Nothing changed|.
                EXIT.
              ENDIF.
            ENDLOOP.
            IF ev_subrc <> 0.
              EXIT.
            ENDIF.
          ENDLOOP.
          IF ev_subrc <> 0.
            EXIT.
          ENDIF.
        ENDIF.

        CASE lv_op.
*         =============================================================
          WHEN 'SAVE' OR 'CHECK'.
            READ TABLE lt_target INTO ls_target INDEX 1.
            IF ls_in-source IS NOT INITIAL.
              SPLIT ls_in-source AT cl_abap_char_utilities=>newline INTO TABLE lt_new.
              LOOP AT lt_new INTO lv_line.
                lv_idx = sy-tabix.
                REPLACE ALL OCCURRENCES OF cl_abap_char_utilities=>cr_lf(1) IN lv_line WITH ``.
                IF strlen( lv_line ) > 255.
                  ev_subrc = 8.
                  ev_message = |Line { lv_idx } is longer than 255 characters. Nothing changed|.
                  EXIT.
                ENDIF.
                MODIFY lt_new FROM lv_line INDEX lv_idx.
              ENDLOOP.
              IF ev_subrc <> 0.
                EXIT.
              ENDIF.
            ENDIF.

*           the saved version: inactive when there is one, else active
            READ REPORT ls_target-name INTO lt_old STATE 'I'.
            IF sy-subrc <> 0.
              READ REPORT ls_target-name INTO lt_old STATE 'A'.
              IF sy-subrc <> 0.
                ev_subrc = 4.
                ev_message = |{ ls_target-name } has no source|.
                EXIT.
              ENDIF.
            ENDIF.

            IF lv_op = 'CHECK'.
              IF ls_in-source IS INITIAL.
                lt_new = lt_old.
              ENDIF.
              IF ls_target-type <> 'PROG'.
*               an include / FM cannot be compiled alone: activation checks it
                EXIT.
              ENDIF.
            ELSE.
              IF lt_new IS INITIAL.
                ev_subrc = 8.
                ev_message = 'SAVE: source is empty. Nothing changed'.
                EXIT.
              ENDIF.
*             base compare (same normalisation as the MCP server)
              CLEAR lv_join.
              lt_cmp = lt_old.
              LOOP AT lt_cmp INTO lv_line.
                lv_idx = sy-tabix.
                REPLACE REGEX `\s+$` IN lv_line WITH ``.
                MODIFY lt_cmp FROM lv_line INDEX lv_idx.
              ENDLOOP.
              DO.
                lv_idx = lines( lt_cmp ).
                IF lv_idx = 0.
                  EXIT.
                ENDIF.
                READ TABLE lt_cmp INTO lv_line INDEX lv_idx.
                IF lv_line IS NOT INITIAL.
                  EXIT.
                ENDIF.
                DELETE lt_cmp INDEX lv_idx.
              ENDDO.
              CONCATENATE LINES OF lt_cmp INTO lv_join
                SEPARATED BY cl_abap_char_utilities=>newline.
              cl_abap_message_digest=>calculate_hash_for_char(
                EXPORTING if_algorithm  = `SHA256`
                          if_data       = lv_join
                IMPORTING ef_hashstring = lv_hash ).
              IF ls_in-base_hash IS INITIAL
                 OR to_upper( lv_hash ) <> to_upper( ls_in-base_hash ).
                ev_subrc = 8.
                ev_message = |{ ls_target-name } changed since it was read. Read it again. Nothing changed|.
                EXIT.
              ENDIF.
            ENDIF.

*           FM: body only. Header (FUNCTION name. + interface comments) fixed
            IF lv_op = 'SAVE' AND ls_target-type = 'FUNC'.
              CLEAR: lv_new_head, lv_old_head, lv_last, lv_ends.
              CLEAR lv_head_ok.
              LOOP AT lt_new INTO lv_line.
                lv_work = lv_line.
                CONDENSE lv_work.
                TRANSLATE lv_work TO UPPER CASE.
                IF lv_head_ok = abap_false.
                  REPLACE REGEX `\s+$` IN lv_line WITH ``.
                  lv_new_head = |{ lv_new_head }{ lv_line }\n|.
                  IF lv_work IS INITIAL OR lv_work(1) = '*' OR lv_work(1) = '"'.
                    CONTINUE.
                  ENDIF.
                  IF lv_work <> |FUNCTION { ls_target-func }.|.
                    EXIT.
                  ENDIF.
                  lv_head_ok = abap_true.
                  CONTINUE.
                ENDIF.
                IF lv_work IS INITIAL OR lv_work(1) = '*' OR lv_work(1) = '"'.
                  CONTINUE.
                ENDIF.
                lv_last = lv_work.
                IF lv_work CP 'ENDFUNCTION*' OR lv_work CP 'FUNCTION *'.
                  lv_ends = lv_ends + 1.
                ENDIF.
              ENDLOOP.
              LOOP AT lt_old INTO lv_line.
                lv_work = lv_line.
                CONDENSE lv_work.
                TRANSLATE lv_work TO UPPER CASE.
                REPLACE REGEX `\s+$` IN lv_line WITH ``.
                lv_old_head = |{ lv_old_head }{ lv_line }\n|.
                IF lv_work CP 'FUNCTION *'.
                  EXIT.
                ENDIF.
              ENDLOOP.
              IF lv_head_ok = abap_false OR lv_last <> 'ENDFUNCTION.'
                 OR lv_ends <> 1 OR lv_new_head <> lv_old_head.
                ev_subrc = 8.
                ev_message = |{ ls_target-func }: only the body can be saved. Keep the header up to | &&
                             |'FUNCTION { ls_target-func }.' as read and one ENDFUNCTION. | &&
                             |Interface changes need SE37 or ADT. Nothing changed|.
                EXIT.
              ENDIF.
*             interface comment lines directly after FUNCTION must stay too
              CLEAR: lv_new_head, lv_old_head.
              LOOP AT lt_new INTO lv_line.
                IF strlen( lv_line ) >= 2 AND lv_line(2) = '*"'.
                  REPLACE REGEX `\s+$` IN lv_line WITH ``.
                  lv_new_head = |{ lv_new_head }{ lv_line }\n|.
                ENDIF.
              ENDLOOP.
              LOOP AT lt_old INTO lv_line.
                IF strlen( lv_line ) >= 2 AND lv_line(2) = '*"'.
                  REPLACE REGEX `\s+$` IN lv_line WITH ``.
                  lv_old_head = |{ lv_old_head }{ lv_line }\n|.
                ENDIF.
              ENDLOOP.
              IF lv_new_head <> lv_old_head.
                ev_subrc = 8.
                ev_message = |{ ls_target-func }: the interface comment block differs. Nothing changed|.
                EXIT.
              ENDIF.
            ENDIF.

*           syntax check before writing (programs only)
            IF ls_target-type = 'PROG'.
              SELECT SINGLE * FROM trdir INTO ls_trdir WHERE name = ls_target-name.
              SYNTAX-CHECK FOR lt_new MESSAGE lv_chkmsg LINE lv_chkline
                WORD lv_chkword PROGRAM ls_target-name DIRECTORY ENTRY ls_trdir.
              IF sy-subrc <> 0.
                CLEAR ls_msg.
                ls_msg-text = lv_chkmsg.
                ls_msg-line = lv_chkline.
                ls_msg-type = 'E'.
                ls_out-checked = abap_true.
*               inactive includes of the user are invisible to this check:
*               tolerate the error only if the new source includes one
                lv_dwuse = abap_false.
                LOOP AT lt_dw INTO ls_dw WHERE uname = sy-uname AND object = 'REPS'
                                           AND obj_name <> ls_target-name.
                  lv_dwname = ls_dw-obj_name.
                  CONDENSE lv_dwname.
                  LOOP AT lt_new INTO lv_line.
                    IF lv_line IS INITIAL OR lv_line(1) = '*'.
                      CONTINUE.
                    ENDIF.
                    TRANSLATE lv_line TO UPPER CASE.
*                   whole names only: separators become blanks
                    REPLACE ALL OCCURRENCES OF '.' IN lv_line WITH ` `.
                    REPLACE ALL OCCURRENCES OF ',' IN lv_line WITH ` `.
                    REPLACE ALL OCCURRENCES OF ':' IN lv_line WITH ` `.
                    lv_line = | { lv_line } |.
                    IF lv_line CS ` INCLUDE ` AND lv_line CS | { lv_dwname } |.
                      lv_dwuse = abap_true.
                      EXIT.
                    ENDIF.
                  ENDLOOP.
                  IF lv_dwuse = abap_true.
                    EXIT.
                  ENDIF.
                ENDLOOP.
                IF lv_dwuse = abap_true AND lv_op = 'SAVE'
                   AND NOT line_exists( lt_dw[ uname = sy-uname object = 'REPS' obj_name = ls_target-name ] ).
                  ls_msg-type = 'W'.
                  APPEND ls_msg TO ls_out-warnings.
                ELSE.
                  APPEND ls_msg TO ls_out-errors.
                  IF lv_op = 'SAVE'.
                    ev_subrc = 8.
                    ev_message = |Syntax error in line { lv_chkline }: { lv_chkmsg }. Nothing changed|.
                    EXIT.
                  ENDIF.
                ENDIF.
              ELSE.
                ls_out-checked = abap_true.
              ENDIF.
            ENDIF.
            IF lv_op = 'CHECK'.
              EXIT.
            ENDIF.

*           transport (outside $ packages)
            IF ls_target-devclass(1) = '$'.
              ls_out-local = abap_true.
            ELSE.
              IF ls_in-transport IS INITIAL.
                ev_subrc = 8.
                ev_message = |{ ls_target-name } is in package { ls_target-devclass }: transport request required. Nothing changed|.
                EXIT.
              ENDIF.
              lv_korrnum = ls_in-transport.
              CLEAR sy-msgid.
              IF ls_target-type = 'FUNC'.
                lv_class = 'FUNC'.
                lv_obj_name = ls_target-func.
              ELSE.
                lv_class = 'ABAP'.
                lv_obj_name = ls_target-name.
              ENDIF.
              CALL FUNCTION 'RS_CORR_INSERT'
                EXPORTING
                  object                   = lv_obj_name
                  object_class             = lv_class
                  global_lock              = space
                  devclass                 = ls_target-devclass
                  korrnum                  = lv_korrnum
                  use_korrnum_immediatedly = abap_true
                  master_language          = ls_target-masterl
                  suppress_dialog          = abap_true
                IMPORTING
                  korrnum                  = lv_used
                EXCEPTIONS
                  cancelled                = 1
                  permission_failure       = 2
                  unknown_objectclass      = 3
                  error_message            = 5
                  OTHERS                   = 4.
              IF sy-subrc <> 0.
                ev_subrc = 8.
                IF sy-msgid IS NOT INITIAL.
                  MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno
                    WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_sapmsg.
                ENDIF.
                ev_message = |Could not record { ls_target-name } on { lv_korrnum }: { lv_sapmsg }. Nothing changed|.
                EXIT.
              ENDIF.
              IF lv_used IS INITIAL.
                lv_used = lv_korrnum.
              ENDIF.
              ls_out-korrnum = lv_used.
              ls_out-recorded = abap_true.
            ENDIF.

*           without the entry a first inactive version gets program type 1,
*           and an include saved that way can no longer be activated
            SELECT SINGLE * FROM trdir INTO ls_trdir WHERE name = ls_target-name.
            INSERT REPORT ls_target-name FROM lt_new STATE 'I' DIRECTORY ENTRY ls_trdir.
            IF sy-subrc <> 0.
              ev_subrc = 8.
              ev_message = |INSERT REPORT { ls_target-name } failed; source not saved|.
              IF ls_out-recorded = abap_true.
                ev_message = |{ ev_message } (but it is already listed on { ls_out-korrnum })|.
              ENDIF.
              EXIT.
            ENDIF.
            ls_out-saved = abap_true.
*           only the source changed: list the include. A FUNC entry means an
*           inactive interface, and activating it without one is cancelled
            lv_obj_type = 'REPS'.
            lv_obj_name = ls_target-name.
            CALL FUNCTION 'RS_INSERT_INTO_WORKING_AREA'
              EXPORTING
                object            = lv_obj_type
                obj_name          = lv_obj_name
              EXCEPTIONS
                wrong_object_name = 1
                OTHERS            = 2.
            IF sy-subrc <> 0.
              ev_subrc = 8.
              ev_message = |{ ls_target-name } saved as inactive version, but NOT added to the inactive list|.
            ENDIF.
            COMMIT WORK AND WAIT.

*         =============================================================
          WHEN 'ACTIVATE'.
            LOOP AT lt_target INTO ls_target.
              lv_idx = lines( lt_act ).
              LOOP AT lt_dw INTO ls_dw WHERE uname = sy-uname.
                lv_prog40 = ls_dw-obj_name.
                IF ( ls_dw-obj_name = ls_target-name AND
                     ( ls_dw-object = 'REPS' OR
                       ( ls_target-type = 'PROG' AND ( ls_dw-object = 'REPT' OR ls_dw-object = 'CUAD' ) ) ) )
                   OR ( ls_target-type = 'FUNC' AND ls_dw-object = 'FUNC' AND ls_dw-obj_name = ls_target-func )
                   OR ( ls_target-type = 'PROG' AND ls_dw-object = 'DYNP' AND lv_prog40 = ls_target-name ).
                  APPEND ls_dw TO lt_act.
                ENDIF.
              ENDLOOP.
*             inactive source that is not on the list
              IF lines( lt_act ) = lv_idx.
                READ REPORT ls_target-name INTO lt_old STATE 'I'.
                IF sy-subrc = 0.
                  CLEAR ls_dw.
                  ls_dw-object = 'REPS'.
                  ls_dw-obj_name = ls_target-name.
                  ls_dw-uname = sy-uname.
                  APPEND ls_dw TO lt_act.
                ENDIF.
              ENDIF.
            ENDLOOP.
*           inactive includes of a requested program that nobody named:
*           the answer must not read as if the whole program were active
            CLEAR lv_pending.
            LOOP AT lt_target INTO ls_target WHERE type = 'PROG'.
              LOOP AT lt_dw INTO ls_dw WHERE uname = sy-uname AND object = 'REPS'.
                lv_name = ls_dw-obj_name.
                READ TABLE lt_target TRANSPORTING NO FIELDS WITH KEY name = lv_name.
                IF sy-subrc = 0.
                  CONTINUE.
                ENDIF.
                SELECT SINGLE master FROM d010inc INTO lv_master
                  WHERE master = ls_target-name AND include = lv_name.
                IF sy-subrc = 0.
                  IF lv_pending IS NOT INITIAL.
                    lv_pending = |{ lv_pending }, |.
                  ENDIF.
                  lv_pending = |{ lv_pending }{ lv_name }|.
                ENDIF.
              ENDLOOP.
            ENDLOOP.
            IF lt_act IS INITIAL AND lv_pending IS NOT INITIAL.
              ev_subrc = 8.
              ev_message = |Nothing activated. Inactive includes of the program: { lv_pending }. Activate them as PROG/I|.
              EXIT.
            ENDIF.
            IF lt_act IS INITIAL.
              ls_out-activated = abap_true.
              ev_message = 'Nothing inactive: the objects are already active'.
              EXIT.
            ENDIF.

*           activation runs the syntax check; UI_DECOUPLED stops popups
            CALL FUNCTION 'RS_WORKING_OBJECTS_ACTIVATE'
              EXPORTING
                with_popup             = space
                suppress_corr_insert   = abap_true
                ui_decoupled           = abap_true
              TABLES
                objects                = lt_act
              EXCEPTIONS
                excp_activation_failed = 1
                cancelled              = 2
                error_message          = 4
                OTHERS                 = 3.
            lv_idx = sy-subrc.
*           a FUNC entry without an inactive interface cancels the call:
*           activate the include of that FM alone and say so
            CLEAR: lv_left, lv_retry.
            IF lv_idx = 2.
              LOOP AT lt_target INTO ls_target WHERE type = 'FUNC'.
                READ TABLE lt_act TRANSPORTING NO FIELDS
                  WITH KEY object = 'REPS' obj_name = ls_target-name.
                IF sy-subrc <> 0.
                  CONTINUE.
                ENDIF.
                SELECT COUNT(*) FROM fupararef
                  WHERE funcname = ls_target-func AND r3state = 'I'.
                IF sy-subrc = 0.
                  CONTINUE.
                ENDIF.
                LOOP AT lt_act INTO ls_dw
                    WHERE object = 'FUNC' AND obj_name = ls_target-func.
                  IF lv_left IS NOT INITIAL.
                    lv_left = |{ lv_left }, |.
                  ENDIF.
                  lv_left = |{ lv_left }{ ls_dw-obj_name }|.
                  DELETE lt_act.
                  lv_retry = abap_true.
                ENDLOOP.
              ENDLOOP.
              IF lv_retry = abap_true.
                CALL FUNCTION 'RS_WORKING_OBJECTS_ACTIVATE'
                  EXPORTING
                    with_popup             = space
                    suppress_corr_insert   = abap_true
                    ui_decoupled           = abap_true
                  TABLES
                    objects                = lt_act
                  EXCEPTIONS
                    excp_activation_failed = 1
                    cancelled              = 2
                    error_message          = 4
                    OTHERS                 = 3.
                lv_idx = sy-subrc.
              ENDIF.
            ENDIF.
*           truth comes from the system, not from sy-subrc
            LOOP AT lt_act INTO ls_dw.
              SELECT SINGLE obj_name FROM dwinactiv INTO ls_dw-obj_name
                WHERE object = ls_dw-object AND obj_name = ls_dw-obj_name
                  AND uname = sy-uname.
              IF sy-subrc = 0.
                CLEAR ls_obj.
                ls_obj-type = ls_dw-object.
                ls_obj-name = ls_dw-obj_name.
                APPEND ls_obj TO ls_out-objects.
              ENDIF.
            ENDLOOP.
            IF lv_idx = 0 AND ls_out-objects IS INITIAL.
              ls_out-activated = abap_true.
              ev_message = 'Activated'.
              IF lv_pending IS NOT INITIAL.
                ev_message = |Activated. Still inactive, not requested: { lv_pending }|.
              ENDIF.
              IF lv_left IS NOT INITIAL.
                ev_message = |{ ev_message }. The interface entry of { lv_left } stays in the inactive list: check it in SE37|.
              ENDIF.
              EXIT.
            ENDIF.
            ev_subrc = 8.
            ev_message = |Activation failed (subrc { lv_idx }). { lines( ls_out-objects ) } of { lines( lt_act ) } entries are still inactive|.
            LOOP AT lt_target INTO ls_target WHERE type = 'PROG'.
              READ REPORT ls_target-name INTO lt_old STATE 'I'.
              IF sy-subrc <> 0.
                CONTINUE.
              ENDIF.
              SELECT SINGLE * FROM trdir INTO ls_trdir WHERE name = ls_target-name.
              SYNTAX-CHECK FOR lt_old MESSAGE lv_chkmsg LINE lv_chkline
                WORD lv_chkword PROGRAM ls_target-name DIRECTORY ENTRY ls_trdir.
              IF sy-subrc <> 0.
                CLEAR ls_msg.
                ls_msg-type = 'E'.
                ls_msg-text = |{ ls_target-name }: { lv_chkmsg }|.
                ls_msg-line = lv_chkline.
                APPEND ls_msg TO ls_out-errors.
              ENDIF.
            ENDLOOP.

*         =============================================================
          WHEN 'SNAPSHOT' OR 'GUARDED'.
            READ TABLE lt_target INTO ls_target INDEX 1.
            IF ls_in-language IS NOT INITIAL.
              lv_lang = ls_in-language(1).
            ELSE.
              lv_lang = sy-langu.
            ENDIF.
            IF lv_op = 'GUARDED'.
              CASE ls_in-inner.
                WHEN 'CUA_WRITE'.
                  ls_in-kind = 'CUA'.
                WHEN 'DYNPRO_INSERT' OR 'DYNPRO_DELETE'.
                  ls_in-kind = 'DYNPRO'.
                WHEN 'TEXTPOOL_WRITE'.
                  ls_in-kind = 'TEXT'.
                WHEN OTHERS.
                  ev_subrc = 8.
                  ev_message = |GUARDED: unsupported action { ls_in-inner }|.
                  EXIT.
              ENDCASE.
*             the inner call must address the locked program only
              /ui2/cl_json=>deserialize( EXPORTING json = ls_in-inner_params CHANGING data = ls_inner ).
              IF to_upper( ls_inner-program ) <> ls_target-name.
                ev_subrc = 8.
                ev_message = 'GUARDED: program of the inner call differs. Nothing changed'.
                EXIT.
              ENDIF.
              IF ls_in-inner = 'DYNPRO_INSERT'.
                /ui2/cl_json=>deserialize( EXPORTING json = ls_inner-dynpro_data CHANGING data = ls_dyn ).
                IF ls_dyn-header-program IS NOT INITIAL
                   AND to_upper( ls_dyn-header-program ) <> ls_target-name.
                  ev_subrc = 8.
                  ev_message = 'GUARDED: screen header names another program. Nothing changed'.
                  EXIT.
                ENDIF.
              ENDIF.
            ENDIF.

            IF lv_op = 'GUARDED'.
              IF to_upper( ls_inner-language ) <> to_upper( ls_in-language )
                 OR to_upper( ls_inner-transport ) <> ls_in-transport.
                ev_subrc = 8.
                ev_message = 'GUARDED: language or request of the inner call differs. Nothing changed'.
                EXIT.
              ENDIF.
              IF ls_in-kind = 'DYNPRO'.
                lv_dynnr = |{ condense( ls_in-dynpro ) ALPHA = IN WIDTH = 4 }|.
                lv_dynnr2 = |{ condense( ls_inner-dynpro ) ALPHA = IN WIDTH = 4 }|.
                IF ls_in-dynpro IS INITIAL OR ls_inner-dynpro IS INITIAL
                   OR lv_dynnr <> lv_dynnr2.
                  ev_subrc = 8.
                  ev_message = 'GUARDED: screen of the inner call differs. Nothing changed'.
                  EXIT.
                ENDIF.
                IF ls_dyn-header-screen IS NOT INITIAL.
                  lv_dynnr2 = |{ condense( ls_dyn-header-screen ) ALPHA = IN WIDTH = 4 }|.
                  IF lv_dynnr <> lv_dynnr2.
                    ev_subrc = 8.
                    ev_message = 'GUARDED: screen header names another screen. Nothing changed'.
                    EXIT.
                  ENDIF.
                ENDIF.
              ENDIF.
            ENDIF.

*           current state of what will be overwritten
            CASE ls_in-kind.
              WHEN 'CUA'.
                CALL FUNCTION 'ZMCP_ADT_DISPATCH'
                  EXPORTING
                    iv_action  = `CUA_FETCH`
                    iv_params  = |\{"program":"{ ls_target-name }","language":"{ lv_lang }"\}|
                  IMPORTING
                    ev_subrc   = lv_idx
                    ev_message = lv_sapmsg
                    ev_result  = lv_work.
              WHEN 'DYNPRO'.
                CALL FUNCTION 'ZMCP_ADT_DISPATCH'
                  EXPORTING
                    iv_action  = `DYNPRO_READ`
                    iv_params  = |\{"program":"{ ls_target-name }","dynpro":"{ condense( ls_in-dynpro ) }"\}|
                  IMPORTING
                    ev_subrc   = lv_idx
                    ev_message = lv_sapmsg
                    ev_result  = lv_work.
              WHEN 'TEXT'.
                lv_tplang = lv_lang.
*               installed helpers differ: STRING or SYREPID / SYLANGU parameters
                lv_tpprog = ls_target-name.
                TRY.
                    CALL FUNCTION 'ZMCP_ADT_TEXTPOOL'
                      EXPORTING
                        iv_action        = `READ`
                        iv_program       = CONV string( ls_target-name )
                        iv_language      = ls_in-language
                        iv_textpool_json = ``
                      IMPORTING
                        ev_subrc         = lv_idx
                        ev_message       = lv_sapmsg
                        ev_result        = lv_work.
                  CATCH cx_sy_dyn_call_illegal_type.
                    CALL FUNCTION 'ZMCP_ADT_TEXTPOOL'
                      EXPORTING
                        iv_action        = `READ`
                        iv_program       = lv_tpprog
                        iv_language      = lv_tplang
                        iv_textpool_json = ``
                      IMPORTING
                        ev_subrc         = lv_idx
                        ev_message       = lv_sapmsg
                        ev_result        = lv_work.
                ENDTRY.
              WHEN OTHERS.
                ev_subrc = 8.
                ev_message = |SNAPSHOT: unsupported kind { ls_in-kind }|.
                EXIT.
            ENDCASE.
            lv_join = |{ lv_idx }:{ lv_work }|.
            cl_abap_message_digest=>calculate_hash_for_char(
              EXPORTING if_algorithm  = `SHA256`
                        if_data       = lv_join
              IMPORTING ef_hashstring = lv_hash ).
            ls_out-hash = lv_hash.
            IF lv_op = 'SNAPSHOT'.
              EXIT.
            ENDIF.
            IF ls_in-base_hash IS INITIAL
               OR to_upper( ls_in-base_hash ) <> to_upper( lv_hash ).
              ev_subrc = 8.
              ev_message = |{ ls_target-name }: changed since it was read. Nothing changed|.
              EXIT.
            ENDIF.

*           transport: screens record themselves, CUA and texts here
            IF ls_target-devclass(1) = '$'.
              ls_out-local = abap_true.
            ELSEIF ls_in-transport IS INITIAL.
              ev_subrc = 8.
              ev_message = |{ ls_target-name } is in package { ls_target-devclass }: transport request required. Nothing changed|.
              EXIT.
            ENDIF.
            IF ls_in-inner = 'CUA_WRITE' AND ls_out-local = abap_false.
              lv_korrnum = to_upper( ls_in-transport ).
              lv_obj_name = ls_target-name.
              CALL FUNCTION 'RS_CORR_INSERT'
                EXPORTING
                  object                   = lv_obj_name
                  object_class             = 'CUAD'
                  global_lock              = space
                  devclass                 = ls_target-devclass
                  korrnum                  = lv_korrnum
                  use_korrnum_immediatedly = abap_true
                  master_language          = ls_target-masterl
                  suppress_dialog          = abap_true
                IMPORTING
                  korrnum                  = lv_used
                EXCEPTIONS
                  cancelled                = 1
                  permission_failure       = 2
                  unknown_objectclass      = 3
                  error_message            = 5
                  OTHERS                   = 4.
              IF sy-subrc <> 0.
                ev_subrc = 8.
                ev_message = |Could not record the GUI status of { ls_target-name } on { lv_korrnum }. Nothing changed|.
                EXIT.
              ENDIF.
              ls_out-korrnum = lv_used.
              ls_out-recorded = abap_true.
            ENDIF.

            IF ls_in-inner = 'TEXTPOOL_WRITE'.
              IF ls_out-local = abap_false.
                CALL FUNCTION 'ZMCP_ADT_DISPATCH'
                  EXPORTING
                    iv_action  = `TEXTPOOL_CORR`
                    iv_params  = ls_in-inner_params
                  IMPORTING
                    ev_subrc   = lv_idx
                    ev_message = lv_sapmsg
                    ev_result  = lv_work.
                IF lv_idx <> 0.
                  ev_subrc = 8.
                  ev_message = |{ lv_sapmsg }. Nothing changed|.
                  EXIT.
                ENDIF.
                /ui2/cl_json=>deserialize( EXPORTING json = lv_work CHANGING data = ls_corr_out ).
                ls_out-korrnum = ls_corr_out-korrnum.
                ls_out-recorded = abap_true.
              ENDIF.
              lv_tplang = sy-langu.
              IF ls_inner-language IS NOT INITIAL.
                lv_tplang = ls_inner-language(1).
              ENDIF.
*             installed helpers differ: STRING or SYREPID / SYLANGU parameters
              lv_tpprog = ls_target-name.
              TRY.
                  CALL FUNCTION 'ZMCP_ADT_TEXTPOOL'
                    EXPORTING
                      iv_action        = `WRITE`
                      iv_program       = CONV string( ls_target-name )
                      iv_language      = ls_inner-language
                      iv_textpool_json = ls_inner-textpool_json
                    IMPORTING
                      ev_subrc         = lv_idx
                      ev_message       = lv_sapmsg
                      ev_result        = lv_work.
                CATCH cx_sy_dyn_call_illegal_type.
                  CALL FUNCTION 'ZMCP_ADT_TEXTPOOL'
                    EXPORTING
                      iv_action        = `WRITE`
                      iv_program       = lv_tpprog
                      iv_language      = lv_tplang
                      iv_textpool_json = ls_inner-textpool_json
                    IMPORTING
                      ev_subrc         = lv_idx
                      ev_message       = lv_sapmsg
                      ev_result        = lv_work.
              ENDTRY.
            ELSE.
              CALL FUNCTION 'ZMCP_ADT_DISPATCH'
                EXPORTING
                  iv_action  = ls_in-inner
                  iv_params  = ls_in-inner_params
                IMPORTING
                  ev_subrc   = lv_idx
                  ev_message = lv_sapmsg
                  ev_result  = lv_work.
            ENDIF.
            IF lv_idx <> 0.
              ev_subrc = 8.
              ev_message = lv_sapmsg.
              IF ls_out-recorded = abap_true.
                ev_message = |{ ev_message } (already listed on { ls_out-korrnum })|.
              ENDIF.
              EXIT.
            ENDIF.
            ls_out-saved = abap_true.
            ls_out-data = lv_work.
            ev_message = lv_sapmsg.
            COMMIT WORK AND WAIT.
        ENDCASE.
      ENDDO.
    CATCH cx_root INTO lx_root.
      ev_subrc = 8.
      ev_message = |{ lv_op }: { lx_root->get_text( ) }|.
      IF ls_out-saved = abap_true.
        ev_message = |{ ev_message } (the change was already saved)|.
      ENDIF.
  ENDTRY.

* always release the locks
  LOOP AT lt_locked INTO ls_target.
    CALL FUNCTION 'DEQUEUE_ESRDIRE'
      EXPORTING
        mode_trdir = 'E'
        name       = ls_target-name
        _scope     = '1'.
    IF ls_target-type = 'FUNC'.
      CALL FUNCTION 'DEQUEUE_ESFUNCTION'
        EXPORTING
          mode_tfdir = 'E'
          funcname   = ls_target-func
          _scope     = '1'.
    ENDIF.
  ENDLOOP.

  ev_result = /ui2/cl_json=>serialize(
    data = ls_out pretty_name = /ui2/cl_json=>pretty_mode-low_case ).
ENDFUNCTION.
