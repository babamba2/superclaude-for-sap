*"* ZCL_MCP_BIZ_SD — local test class for the impact-graph slice 1a queries (ABAP Unit).
*"* Refusal paths only: no SAP business data is needed and nothing is read beyond MARA. Run with the
*"* install (RunUnitTest) before any live call.

CLASS ltcl_slice1a DEFINITION FINAL FOR TESTING DURATION SHORT RISK LEVEL HARMLESS.
  PRIVATE SECTION.
    DATA mo_cut TYPE REF TO zif_mcp_biz_action.
    METHODS setup.
    METHODS run
      IMPORTING iv_action        TYPE string
                is_params        TYPE zif_mcp_biz_action=>ty_params
      RETURNING VALUE(rs_result) TYPE zif_mcp_biz_action=>ty_result.
    METHODS failed_with
      IMPORTING is_result TYPE zif_mcp_biz_action=>ty_result
                iv_part   TYPE string.
    METHODS items_need_params FOR TESTING.
    METHODS items_missing_material FOR TESTING.
ENDCLASS.


CLASS ltcl_slice1a IMPLEMENTATION.

  METHOD setup.
    CREATE OBJECT mo_cut TYPE zcl_mcp_biz_sd.
  ENDMETHOD.


  METHOD run.
    rs_result = mo_cut->query( iv_action = iv_action is_params = is_params ).
  ENDMETHOD.


  METHOD failed_with.
    DATA ls_msg TYPE zif_mcp_biz_action=>ty_message.

    cl_abap_unit_assert=>assert_equals( act = is_result-failed exp = abap_true ).
    cl_abap_unit_assert=>assert_initial( act = is_result-rows ).
    READ TABLE is_result-messages INTO ls_msg INDEX 1.
    cl_abap_unit_assert=>assert_subrc( ).
    cl_abap_unit_assert=>assert_equals( act = ls_msg-type exp = 'E' ).
    IF iv_part IS NOT INITIAL.
      cl_abap_unit_assert=>assert_true( act = boolc( ls_msg-message CS iv_part ) ).
    ENDIF.
  ENDMETHOD.


  METHOD items_need_params.
    DATA ls_p TYPE zif_mcp_biz_action=>ty_params.

    ls_p-matnr = 'ZZ_NO_SUCH_MAT'.
    failed_with( is_result = run( iv_action = 'SD.SO.ITEMS_BY_MATERIAL' is_params = ls_p ) iv_part = 'required' ).
  ENDMETHOD.


  METHOD items_missing_material.
    DATA ls_p TYPE zif_mcp_biz_action=>ty_params.

    ls_p-matnr = 'ZZ_NO_SUCH_MAT'.
    ls_p-werks = '0001'.
    failed_with( is_result = run( iv_action = 'SD.SO.ITEMS_BY_MATERIAL' is_params = ls_p ) iv_part = 'does not exist' ).
  ENDMETHOD.

ENDCLASS.
