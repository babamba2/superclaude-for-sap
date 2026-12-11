FUNCTION zmcp_adt_source_diag
  IMPORTING
    VALUE(iv_params) TYPE string
  EXPORTING
    VALUE(ev_subrc) TYPE i
    VALUE(ev_message) TYPE string
    VALUE(ev_result) TYPE string.

* ZMCP_ADT_SOURCE_DIAG - where-used and ST22 dump headers for the OData
* source backend. Reads only. Called by ZMCP_ADT_SOURCE (same function group).
* Actions: WHERE_USED (cross-reference tables WBCROSSGT / CROSS / D010INC and
*          DDIC usage DD03L / DD04L / DD40L),
*          DUMPS (SNAP header rows: error, program, include, line; with a
*          full key one dump). Variable contents never leave SAP.
* ev_subrc: 0 ok, 4 not found, 8 error or no authorization.
* Install for development systems only. ABAP 7.40.

  TYPES: BEGIN OF ty_ref,
           name         TYPE string,
           type         TYPE string,
           include      TYPE string,
           package_name TYPE string,
           usage        TYPE string,
         END OF ty_ref.
  TYPES: BEGIN OF ty_dump,
           datum         TYPE snap-datum,
           uzeit         TYPE snap-uzeit,
           ahost         TYPE snap-ahost,
           uname         TYPE snap-uname,
           mandt         TYPE snap-mandt,
           modno         TYPE snap-modno,
           runtime_error TYPE string,
           program       TYPE string,
           include       TYPE string,
           line          TYPE string,
         END OF ty_dump.
  DATA: BEGIN OF ls_in,
          action      TYPE string,
          object_name TYPE string,
          object_type TYPE string,
          max_rows    TYPE i,
          date_from   TYPE string,
          date_to     TYPE string,
          user        TYPE string,
          datum       TYPE string,
          uzeit       TYPE string,
          ahost       TYPE string,
          uname       TYPE string,
          mandt       TYPE string,
          modno       TYPE string,
        END OF ls_in.
  DATA: BEGIN OF ls_refs,
          references TYPE STANDARD TABLE OF ty_ref WITH DEFAULT KEY,
          truncated  TYPE abap_bool,
        END OF ls_refs.
  DATA: BEGIN OF ls_dumps,
          dumps     TYPE STANDARD TABLE OF ty_dump WITH DEFAULT KEY,
          truncated TYPE abap_bool,
        END OF ls_dumps.

* where-used
  DATA: lv_name     TYPE string,
        lv_type     TYPE string,
        lv_max      TYPE i,
        lv_obj      TYPE c LENGTH 40,
        lv_like     TYPE c LENGTH 41,
        lv_prefix   TYPE string,
        lv_key      TYPE string,
        lv_object   TYPE tadir-object,
        lv_objnm    TYPE tadir-obj_name,
        lv_devclass TYPE tadir-devclass,
        lv_pname    TYPE tfdir-pname,
        lv_func     TYPE tfdir-funcname,
        lv_incno    TYPE tfdir-include,
        lv_subc     TYPE trdir-subc,
        lv_program  TYPE trdir-name,
        lv_inc      TYPE programm,
        lv_incstr   TYPE string,
        lv_main     TYPE string,
        lv_suffix   TYPE string,
        lv_tail     TYPE string,
        lv_len      TYPE i,
        lv_off      TYPE i,
        lt_incs     TYPE STANDARD TABLE OF programm WITH DEFAULT KEY,
        lt_funcs    TYPE STANDARD TABLE OF tfdir-funcname WITH DEFAULT KEY,
        lt_wbgt     TYPE STANDARD TABLE OF wbcrossgt,
        ls_wbgt     TYPE wbcrossgt,
        lt_cross    TYPE STANDARD TABLE OF cross,
        ls_cross    TYPE cross,
        lt_d010     TYPE STANDARD TABLE OF d010inc,
        ls_d010     TYPE d010inc,
        lt_dd03l    TYPE STANDARD TABLE OF dd03l,
        ls_dd03l    TYPE dd03l,
        lt_dd04l    TYPE STANDARD TABLE OF dd04l,
        ls_dd04l    TYPE dd04l,
        lt_dd40l    TYPE STANDARD TABLE OF dd40l,
        ls_dd40l    TYPE dd40l,
        lt_ddic     TYPE STANDARD TABLE OF ty_ref WITH DEFAULT KEY,
        ls_ref      TYPE ty_ref,
        lt_seen     TYPE SORTED TABLE OF string WITH UNIQUE KEY table_line.

* dumps
  DATA: ls_snap   TYPE snap,
        ls_dump   TYPE ty_dump,
        lv_from   TYPE d,
        lv_to     TYPE d,
        lv_fetch  TYPE i,
        lv_x      TYPE i,
        lv_flen   TYPE i,
        lv_found  TYPE i,
        lv_single TYPE abap_bool,
        lv_tag    TYPE c LENGTH 2,
        lv_value  TYPE string,
        lr_user   TYPE RANGE OF snap-uname,
        lr_mandt  TYPE RANGE OF snap-mandt,
        lr_host   TYPE RANGE OF snap-ahost,
        lr_time   TYPE RANGE OF snap-uzeit,
        lr_modno  TYPE RANGE OF snap-modno,
        ls_user   LIKE LINE OF lr_user,
        ls_mandt  LIKE LINE OF lr_mandt,
        ls_host   LIKE LINE OF lr_host,
        ls_time   LIKE LINE OF lr_time,
        ls_modno  LIKE LINE OF lr_modno.
  FIELD-SYMBOLS <lv_buf> TYPE c.

  CLEAR: ev_subrc, ev_message, ev_result.
  /ui2/cl_json=>deserialize( EXPORTING json = iv_params CHANGING data = ls_in ).
  TRANSLATE ls_in-action TO UPPER CASE.

  CASE ls_in-action.
    WHEN 'WHERE_USED'.
      lv_name = ls_in-object_name.
      TRANSLATE lv_name TO UPPER CASE.
      CONDENSE lv_name NO-GAPS.
      lv_type = ls_in-object_type.
      TRANSLATE lv_type TO LOWER CASE.
      CONDENSE lv_type NO-GAPS.
*     GROUP|FM_NAME, the form ADT wants on S/4HANA
      IF lv_type = 'function_module' AND lv_name CS '|'.
        lv_off = sy-fdpos + 1.
        lv_name = lv_name+lv_off.
      ENDIF.
      IF lv_name IS INITIAL OR strlen( lv_name ) > 40 OR lv_name CA '*%'.
        ev_subrc = 8.
        ev_message = 'WHERE_USED: object_name is missing, too long or a pattern'.
        RETURN.
      ENDIF.
      lv_obj = lv_name.
      lv_objnm = lv_name.
      CASE lv_type.
        WHEN 'class'.
          lv_object = 'CLAS'.
        WHEN 'interface'.
          lv_object = 'INTF'.
        WHEN 'program' OR 'include'.
          lv_object = 'PROG'.
        WHEN 'functiongroup'.
          lv_object = 'FUGR'.
        WHEN 'function_module'.
          lv_object = 'FUGR'.
          IF strlen( lv_name ) > 30.
            ev_subrc = 8.
            ev_message = 'WHERE_USED: function module name is too long'.
            RETURN.
          ENDIF.
          lv_func = lv_name.
          SELECT SINGLE pname FROM tfdir INTO lv_pname WHERE funcname = lv_func.
          IF sy-subrc <> 0.
            ev_subrc = 4.
            ev_message = |Function module { lv_name } not found|.
            RETURN.
          ENDIF.
          lv_objnm = lv_pname.
          REPLACE FIRST OCCURRENCE OF 'SAPL' IN lv_objnm WITH ''.
        WHEN 'table' OR 'structure'.
          lv_object = 'TABL'.
        WHEN 'dataelement'.
          lv_object = 'DTEL'.
        WHEN 'domain'.
          lv_object = 'DOMA'.
        WHEN 'view'.
          lv_object = 'VIEW'.
        WHEN 'tabletype'.
          lv_object = 'TTYP'.
        WHEN 'transaction'.
          lv_object = 'TRAN'.
        WHEN 'messageclass'.
          lv_object = 'MSAG'.
        WHEN OTHERS.
          ev_subrc = 8.
          ev_message = |WHERE_USED: object_type { lv_type } is not supported|.
          RETURN.
      ENDCASE.
      SELECT SINGLE devclass FROM tadir INTO lv_devclass
        WHERE pgmid = 'R3TR' AND object = lv_object AND obj_name = lv_objnm.
      AUTHORITY-CHECK OBJECT 'S_DEVELOP'
        ID 'DEVCLASS' FIELD lv_devclass
        ID 'OBJTYPE' FIELD lv_object
        ID 'OBJNAME' FIELD lv_objnm
        ID 'P_GROUP' DUMMY
        ID 'ACTVT' FIELD '03'.
      IF sy-subrc <> 0.
        ev_subrc = 8.
        ev_message = |No display authorization (S_DEVELOP) for { lv_name }|.
        RETURN.
      ENDIF.

      lv_max = ls_in-max_rows.
      IF lv_max <= 0 OR lv_max > 5000.
        lv_max = 1000.
      ENDIF.

      CASE lv_type.
        WHEN 'class' OR 'interface' OR 'table' OR 'structure' OR 'dataelement'
          OR 'domain' OR 'view' OR 'tabletype'.
*         the type itself plus its components (ZCL_X\ME:M, ZTAB\FIELD)
          CONCATENATE lv_name '\' INTO lv_prefix.
          CONCATENATE lv_prefix '%' INTO lv_like.
          SELECT * FROM wbcrossgt INTO TABLE lt_wbgt UP TO lv_max ROWS
            WHERE ( otype = 'TY' OR otype = 'DA' OR otype = 'ME' OR otype = 'EV' )
              AND ( name = lv_obj OR name LIKE lv_like ).
          IF lines( lt_wbgt ) >= lv_max.
            ls_refs-truncated = abap_true.
          ENDIF.
          lv_len = strlen( lv_prefix ).
          LOOP AT lt_wbgt INTO ls_wbgt.
*           "_" is a LIKE wildcard, so check the prefix again
            IF ls_wbgt-name <> lv_obj.
              lv_key = ls_wbgt-name.
              IF strlen( lv_key ) <= lv_len OR lv_key(lv_len) <> lv_prefix.
                CONTINUE.
              ENDIF.
            ENDIF.
            APPEND ls_wbgt-include TO lt_incs.
          ENDLOOP.

          CLEAR ls_ref.
          CASE lv_type.
            WHEN 'dataelement'.
              SELECT * FROM dd03l INTO TABLE lt_dd03l UP TO lv_max ROWS
                WHERE rollname = lv_obj AND as4local = 'A'.
              ls_ref-type = 'TABL/DT'.
              ls_ref-usage = 'DDIC field type'.
              LOOP AT lt_dd03l INTO ls_dd03l.
                ls_ref-name = ls_dd03l-tabname.
                APPEND ls_ref TO lt_ddic.
              ENDLOOP.
            WHEN 'domain'.
              SELECT * FROM dd04l INTO TABLE lt_dd04l UP TO lv_max ROWS
                WHERE domname = lv_obj AND as4local = 'A'.
              ls_ref-type = 'DTEL/DE'.
              ls_ref-usage = 'DDIC domain'.
              LOOP AT lt_dd04l INTO ls_dd04l.
                ls_ref-name = ls_dd04l-rollname.
                APPEND ls_ref TO lt_ddic.
              ENDLOOP.
            WHEN 'table' OR 'structure'.
              SELECT * FROM dd03l INTO TABLE lt_dd03l UP TO lv_max ROWS
                WHERE ( precfield = lv_obj OR rollname = lv_obj )
                  AND as4local = 'A'.
              ls_ref-type = 'TABL/DT'.
              ls_ref-usage = 'DDIC include / component'.
              LOOP AT lt_dd03l INTO ls_dd03l.
                IF ls_dd03l-tabname = lv_obj.
                  CONTINUE.
                ENDIF.
                ls_ref-name = ls_dd03l-tabname.
                APPEND ls_ref TO lt_ddic.
              ENDLOOP.
              SELECT * FROM dd40l INTO TABLE lt_dd40l UP TO lv_max ROWS
                WHERE rowtype = lv_obj AND as4local = 'A'.
              ls_ref-type = 'TTYP/DA'.
              ls_ref-usage = 'DDIC table type row'.
              LOOP AT lt_dd40l INTO ls_dd40l.
                ls_ref-name = ls_dd40l-typename.
                APPEND ls_ref TO lt_ddic.
              ENDLOOP.
          ENDCASE.
          IF lines( lt_dd03l ) >= lv_max OR lines( lt_dd04l ) >= lv_max
             OR lines( lt_dd40l ) >= lv_max.
            ls_refs-truncated = abap_true.
          ENDIF.

        WHEN 'function_module' OR 'functiongroup'.
          IF lv_type = 'function_module'.
            APPEND lv_func TO lt_funcs.
          ELSE.
            IF lv_name(1) = '/'.
              lv_program = lv_name.
              REPLACE REGEX '^(/[^/]+/)' IN lv_program WITH '$1SAPL'.
            ELSE.
              CONCATENATE 'SAPL' lv_name INTO lv_program.
            ENDIF.
            lv_pname = lv_program.
            SELECT funcname FROM tfdir INTO TABLE lt_funcs UP TO 500 ROWS
              WHERE pname = lv_pname.
          ENDIF.
          LOOP AT lt_funcs INTO lv_func.
            lv_len = lv_max - lines( lt_cross ).
            IF lv_len <= 0.
              ls_refs-truncated = abap_true.
              EXIT.
            ENDIF.
            SELECT * FROM cross APPENDING TABLE lt_cross UP TO lv_len ROWS
              WHERE type = 'F' AND name = lv_func.
          ENDLOOP.

        WHEN 'program'.
          SELECT * FROM cross INTO TABLE lt_cross UP TO lv_max ROWS
            WHERE type = 'R' AND name = lv_obj.
        WHEN 'transaction'.
          SELECT * FROM cross INTO TABLE lt_cross UP TO lv_max ROWS
            WHERE type = 'T' AND name = lv_obj.
        WHEN 'messageclass'.
*         CROSS: class padded to 20 characters + number (3 digits)
          IF strlen( lv_name ) > 20.
            ev_subrc = 8.
            ev_message = 'WHERE_USED: message class name is too long'.
            RETURN.
          ENDIF.
          CLEAR lv_like.
          lv_like(20) = lv_name.
          lv_like+20(3) = '___'.
          SELECT * FROM cross INTO TABLE lt_cross UP TO lv_max ROWS
            WHERE type = 'N' AND ( name = lv_obj OR name LIKE lv_like ).
        WHEN 'include'.
          SELECT * FROM d010inc INTO TABLE lt_d010 UP TO lv_max ROWS
            WHERE include = lv_obj.
          IF lines( lt_d010 ) >= lv_max.
            ls_refs-truncated = abap_true.
          ENDIF.
          LOOP AT lt_d010 INTO ls_d010.
            APPEND ls_d010-master TO lt_incs.
          ENDLOOP.
      ENDCASE.

      IF lines( lt_cross ) >= lv_max.
        ls_refs-truncated = abap_true.
      ENDIF.
      LOOP AT lt_cross INTO ls_cross.
        APPEND ls_cross-include TO lt_incs.
      ENDLOOP.

      SORT lt_incs.
      DELETE ADJACENT DUPLICATES FROM lt_incs.
      DELETE lt_incs WHERE table_line IS INITIAL.

*     include name -> repository object
      LOOP AT lt_incs INTO lv_inc.
        IF lines( ls_refs-references ) >= lv_max.
          ls_refs-truncated = abap_true.
          EXIT.
        ENDIF.
        CLEAR: ls_ref, lv_object, lv_objnm.
        lv_incstr = lv_inc.
        lv_len = strlen( lv_incstr ).
        ls_ref-include = lv_incstr.
        FIND '=' IN lv_incstr MATCH OFFSET lv_off.
        IF sy-subrc = 0 AND lv_off > 0.
*         section include of a class / interface pool
          lv_main = lv_incstr(lv_off).
          lv_off = lv_len - 2.
          lv_suffix = lv_incstr+lv_off(2).
          IF lv_suffix = 'IU' OR lv_suffix = 'IP'.
            ls_ref-type = 'INTF/OI'.
            lv_object = 'INTF'.
          ELSE.
            ls_ref-type = 'CLAS/OC'.
            lv_object = 'CLAS'.
          ENDIF.
          ls_ref-name = lv_main.
          lv_objnm = lv_main.
        ELSEIF lv_len > 4 AND lv_incstr(4) = 'SAPL'.
          ls_ref-name = lv_incstr+4.
          ls_ref-type = 'FUGR/F'.
          lv_object = 'FUGR'.
          lv_objnm = ls_ref-name.
        ELSEIF lv_len > 4 AND lv_incstr(1) = 'L'.
*         possible function group include L<group><3 characters>
          lv_off = lv_len - 4.
          lv_main = lv_incstr+1(lv_off).
          lv_off = lv_len - 3.
          lv_tail = lv_incstr+lv_off(3).
          lv_objnm = lv_main.
          SELECT SINGLE obj_name FROM tadir INTO lv_objnm
            WHERE pgmid = 'R3TR' AND object = 'FUGR' AND obj_name = lv_objnm.
          IF sy-subrc = 0.
            lv_object = 'FUGR'.
            ls_ref-name = lv_incstr.
            ls_ref-type = 'FUGR/I'.
            IF lv_tail(1) = 'U' AND lv_tail+1(2) CO '0123456789'.
              CONCATENATE 'SAPL' lv_main INTO lv_pname.
              lv_incno = lv_tail+1(2).
              SELECT SINGLE funcname FROM tfdir INTO lv_func
                WHERE pname = lv_pname AND include = lv_incno.
              IF sy-subrc = 0.
                ls_ref-name = lv_func.
                ls_ref-type = 'FUGR/FF'.
              ENDIF.
            ENDIF.
          ENDIF.
        ENDIF.
        IF lv_object IS INITIAL.
*         plain program or program include
          lv_program = lv_inc.
          CLEAR lv_subc.
          SELECT SINGLE subc FROM trdir INTO lv_subc WHERE name = lv_program.
          ls_ref-name = lv_incstr.
          IF lv_subc = 'I'.
            ls_ref-type = 'PROG/I'.
          ELSE.
            ls_ref-type = 'PROG/P'.
          ENDIF.
          lv_object = 'PROG'.
          lv_objnm = lv_incstr.
        ENDIF.
        CONCATENATE ls_ref-type ls_ref-name INTO lv_key SEPARATED BY '/'.
        INSERT lv_key INTO TABLE lt_seen.
        IF sy-subrc <> 0.
          CONTINUE.
        ENDIF.
        CLEAR lv_devclass.
        SELECT SINGLE devclass FROM tadir INTO lv_devclass
          WHERE pgmid = 'R3TR' AND object = lv_object AND obj_name = lv_objnm.
        ls_ref-package_name = lv_devclass.
        APPEND ls_ref TO ls_refs-references.
      ENDLOOP.

      LOOP AT lt_ddic INTO ls_ref.
        IF lines( ls_refs-references ) >= lv_max.
          ls_refs-truncated = abap_true.
          EXIT.
        ENDIF.
        CONCATENATE ls_ref-type ls_ref-name INTO lv_key SEPARATED BY '/'.
        INSERT lv_key INTO TABLE lt_seen.
        IF sy-subrc <> 0.
          CONTINUE.
        ENDIF.
        lv_object = ls_ref-type(4).
        lv_objnm = ls_ref-name.
        CLEAR lv_devclass.
        SELECT SINGLE devclass FROM tadir INTO lv_devclass
          WHERE pgmid = 'R3TR' AND object = lv_object AND obj_name = lv_objnm.
        ls_ref-package_name = lv_devclass.
        APPEND ls_ref TO ls_refs-references.
      ENDLOOP.

      ev_result = /ui2/cl_json=>serialize(
        data = ls_refs pretty_name = /ui2/cl_json=>pretty_mode-low_case ).

    WHEN 'DUMPS'.
*     same checks as ST22
      IF cl_st22_tools=>check_user_authorization_st22( ) <> 'X'.
        ev_subrc = 8.
        ev_message = 'No ST22 authorization (S_TCODE ST22, S_DEVELOP, ACTVT 03)'.
        RETURN.
      ENDIF.
      IF cl_st22_tools=>check_user_authoriz_client( )
         <> cl_st22_tools=>c_authorization_all_clients.
        ls_mandt-sign = 'I'.
        ls_mandt-option = 'EQ'.
        ls_mandt-low = sy-mandt.
        APPEND ls_mandt TO lr_mandt.
      ENDIF.

      lv_single = boolc( ls_in-datum IS NOT INITIAL ).
      IF lv_single = abap_true.
        ls_in-date_from = ls_in-datum.
        ls_in-date_to = ls_in-datum.
        ls_in-user = ls_in-uname.
      ENDIF.
      REPLACE ALL OCCURRENCES OF '-' IN ls_in-date_from WITH ''.
      REPLACE ALL OCCURRENCES OF '-' IN ls_in-date_to WITH ''.
      " Server date on purpose: SNAP stores dumps by server date
      lv_to = sy-datum.
      IF strlen( ls_in-date_to ) = 8 AND ls_in-date_to CO '0123456789'.
        lv_to = ls_in-date_to.
      ENDIF.
      lv_from = lv_to - 7.
      IF strlen( ls_in-date_from ) = 8 AND ls_in-date_from CO '0123456789'.
        lv_from = ls_in-date_from.
      ENDIF.
      TRANSLATE ls_in-user TO UPPER CASE.
      IF ls_in-user IS NOT INITIAL.
        ls_user-sign = 'I'.
        ls_user-option = 'EQ'.
        ls_user-low = ls_in-user.
        APPEND ls_user TO lr_user.
      ENDIF.
      IF lv_single = abap_true.
        ls_time-sign = 'I'.
        ls_time-option = 'EQ'.
        ls_time-low = ls_in-uzeit.
        APPEND ls_time TO lr_time.
        ls_host-sign = 'I'.
        ls_host-option = 'EQ'.
        ls_host-low = ls_in-ahost.
        APPEND ls_host TO lr_host.
        ls_modno-sign = 'I'.
        ls_modno-option = 'EQ'.
        ls_modno-low = ls_in-modno.
        APPEND ls_modno TO lr_modno.
*       narrows the client, never widens the authorized range
        IF ls_in-mandt IS NOT INITIAL AND lr_mandt IS INITIAL.
          ls_mandt-sign = 'I'.
          ls_mandt-option = 'EQ'.
          ls_mandt-low = ls_in-mandt.
          APPEND ls_mandt TO lr_mandt.
        ENDIF.
      ENDIF.

      lv_max = ls_in-max_rows.
      IF lv_max <= 0 OR lv_max > 1000.
        lv_max = 200.
      ENDIF.
      lv_fetch = lv_max + 1.

      SELECT * FROM snap INTO ls_snap UP TO lv_fetch ROWS
        WHERE datum BETWEEN lv_from AND lv_to
          AND uzeit IN lr_time
          AND ahost IN lr_host
          AND uname IN lr_user
          AND mandt IN lr_mandt
          AND modno IN lr_modno
          AND seqno = '000'
        ORDER BY datum DESCENDING uzeit DESCENDING.

        CLEAR ls_dump.
        MOVE-CORRESPONDING ls_snap TO ls_dump.
*       FLIST: <tag(2)><length(3)><value> ... '%' (as RS_ST22_GET_DUMPS)
        ASSIGN ls_snap-flist(1600) TO <lv_buf> RANGE ls_snap.
        IF sy-subrc = 0.
          CLEAR: lv_x, lv_found.
          TRY.
              WHILE lv_x < 1595 AND lv_found < 4.
                IF <lv_buf>+lv_x(1) = '%'.
                  EXIT.
                ENDIF.
                lv_tag = <lv_buf>+lv_x(2).
                lv_x = lv_x + 2.
                lv_flen = <lv_buf>+lv_x(3).
                lv_x = lv_x + 3.
                IF lv_flen <= 0 OR lv_x + lv_flen > 1600.
                  EXIT.
                ENDIF.
                lv_value = <lv_buf>+lv_x(lv_flen).
                CASE lv_tag.
                  WHEN 'FC'.
                    ls_dump-runtime_error = lv_value.
                    lv_found = lv_found + 1.
                  WHEN 'AP'.
                    ls_dump-program = lv_value.
                    lv_found = lv_found + 1.
                  WHEN 'AI'.
                    ls_dump-include = lv_value.
                    lv_found = lv_found + 1.
                  WHEN 'AL'.
                    CONDENSE lv_value.
                    ls_dump-line = lv_value.
                    lv_found = lv_found + 1.
                ENDCASE.
                lv_x = lv_x + lv_flen.
              ENDWHILE.
            CATCH cx_sy_conversion_error cx_sy_data_access_error.
*             inconsistent stream - keep the header fields
          ENDTRY.
        ENDIF.
        APPEND ls_dump TO ls_dumps-dumps.
      ENDSELECT.

      IF lines( ls_dumps-dumps ) > lv_max.
        lv_fetch = lv_max + 1.
        DELETE ls_dumps-dumps FROM lv_fetch.
        ls_dumps-truncated = abap_true.
      ENDIF.
      IF lv_single = abap_true AND ls_dumps-dumps IS INITIAL.
        ev_subrc = 4.
        ev_message = 'Dump not found (already deleted, or not visible to you)'.
        RETURN.
      ENDIF.
      ev_result = /ui2/cl_json=>serialize(
        data = ls_dumps pretty_name = /ui2/cl_json=>pretty_mode-low_case ).

    WHEN OTHERS.
      ev_subrc = 8.
      ev_message = |Unknown diagnostic action: { ls_in-action }|.
  ENDCASE.
ENDFUNCTION.
