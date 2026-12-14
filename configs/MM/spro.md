# MM - Materials Management SPRO Configuration
# MM - 자재 관리 SPRO 설정

## Enterprise Structure
| Config Name | System | Table/View | Description |
|------------|--------|-----------|-------------|
| Define Plant | ECC/S4 | V_T001W | Plant definition / 플랜트 정의 |
| Define Storage Location | ECC/S4 | V_T001L | Storage Location definition / 저장 위치 정의 |
| Define Purchasing Organization | ECC/S4 | V_T024E | Purchasing Organization definition / 구매 조직 정의 |
| Assign Purchasing Organization to Company Code | ECC/S4 | T024E | Assign Purchasing Organization to Company Code / 구매 조직을 회사코드에 배정 |
| Assign Purchasing Organization to Plant | ECC/S4 | T024W | Assign Purchasing Organization to Plant / 구매 조직을 플랜트에 배정 |
| Define Purchasing Group | ECC/S4 | T024 | Purchasing Group definition / 구매 그룹 정의 |
| Assign Plant to Company Code | ECC/S4 | V_T001K | Assign Plant to Company Code / 플랜트를 회사코드에 배정 |

## Master Data
| Config Name | System | Table/View | Description |
|------------|--------|-----------|-------------|
| Define Material Types | ECC/S4 | T134 | Material Type definition (ROH, HALB, FERT, HAWA...) / 자재 유형 정의 (ROH, HALB, FERT, HAWA...) |
| Define Number Ranges for Material Types | ECC/S4 | T134 | Number Ranges for Material Types / 자재 유형별 번호 범위 |
| Define Industry Sectors | ECC/S4 | T137 | Industry Sectors definition / 산업 분야 정의 |
| Define Material Groups | ECC/S4 | V_T023 | Material Groups definition / 자재 그룹 정의 |
| Define Units of Measure | ECC/S4 | T006 | Units of Measure definition / 측정 단위 정의 |
| Define Vendor Account Groups | ECC | V_T077K | Vendor Account Groups definition / 공급업체 계정 그룹 정의 — S/4HANA: BP Groups via BUCF |
| Define Number Ranges for Vendors | ECC | T077K | Number Ranges for Vendors / 공급업체 번호 범위 — S/4HANA: BP Number Ranges via BUCF |
| Define Info Record Types | ECC/S4 | EINE | Info Record Types definition / 정보 레코드 유형 정의 |
| Define Source List | ECC/S4 | EORD | Source List definition / 소스 목록 정의 |

## Basic Functions / Valuation
| Config Name | System | Table/View | Description |
|------------|--------|-----------|-------------|
| Define Valuation Areas | ECC/S4 | V_T001K | Valuation Areas definition / 평가 영역 정의 |
| Define Valuation Classes | ECC/S4 | T025 | Valuation Classes definition / 평가 클래스 정의 |
| Define Account Category Reference | ECC/S4 | T025K | Account Category Reference definition / 계정 범주 참조 정의 |
| Configure Account Determination | ECC/S4 | T030 | Automatic Account Determination (GBB, BSX...) / 자동 계정 결정 설정 (GBB, BSX...) |
| Define Price Control | ECC/S4 | V_T001W_PC | Price Control definition (S=Standard, V=Moving Average) / 가격 통제 정의 (S=Standard, V=Moving Average) |
| Split Valuation Configuration | ECC/S4 | T149D | Split Valuation Configuration / 분할 평가 설정 |

## Purchasing Configuration
| Config Name | System | Table/View | Description |
|------------|--------|-----------|-------------|
| Define Document Types for PO | ECC/S4 | V_T161 | PO Document Types definition (NB, FO, UB...) / 구매 오더 문서 유형 정의 (NB, FO, UB...) |
| Define Number Ranges for PO | ECC/S4 | T161 | Number Ranges for PO / 구매 오더 번호 범위 |
| Define Item Categories for PO | ECC/S4 | V_T163 | PO Item Categories definition (K, L, D, B...) / 구매 오더 항목 범주 정의 (K, L, D, B...) |
| Define Account Assignment Categories | ECC/S4 | V_T163K | Account Assignment Categories definition (K=Cost Center, P=Project...) / 계정 배정 범주 정의 (K=Cost Center, P=Project...) |
| Set Tolerance Limits for PO | ECC/S4 | T169G | Tolerance Limits for PO / 구매 오더 허용 오차 한도 설정 |
| Define Release Groups | ECC/S4 | T16FG | Release groups (PO / PR) / 릴리스 그룹 |
| Define Release Codes | ECC/S4 | T16FC | Release codes / 릴리스 코드 |
| Define Release Indicators | ECC/S4 | T16FB | Release indicators of purchasing documents / 릴리스 지시자 |
| Define Release Strategies | ECC/S4 | T16FS | Release strategies and their release code sequence / 릴리스 전략과 승인 코드 순서 |
| Define Release Prerequisites | ECC/S4 | T16FV | Release prerequisites between codes / 릴리스 전제조건 |
| Define Release Statuses | ECC/S4 | T16FK | Release statuses / 릴리스 상태 |
| Release Group Texts | ECC/S4 | T16FH | Descriptions of release groups / 릴리스 그룹 텍스트 |
| Release Code Texts | ECC/S4 | T16FD | Descriptions of release codes / 릴리스 코드 텍스트 |
| Release Strategy Texts | ECC/S4 | T16FT | Descriptions of release strategies / 릴리스 전략 텍스트 |
| Release Indicator Texts | ECC/S4 | T16FE | Descriptions of release indicators / 릴리스 지시자 텍스트 |
| Configure Conditions for Purchasing | ECC/S4 | T685 | Conditions for Purchasing / 구매 조건 설정 |
| Define Price Determination Schema | ECC/S4 | T683 | Price Determination Schema definition / 가격 결정 스키마 정의 |

The conditions that pick a release strategy (value, purchasing group, plant …) are classification data (class type 032), not in these tables — check them in CL24N.

## Inventory Management
| Config Name | System | Table/View | Description |
|------------|--------|-----------|-------------|
| Define Movement Types | ECC/S4 | T156 | Movement Types definition (101, 201, 261, 301...) / 이동 유형 정의 (101, 201, 261, 301...) |
| Define Special Stock Types | ECC/S4 | T148 | Special Stock Types definition / 특수 재고 유형 정의 |
| Configure Goods Receipt Tolerances | ECC/S4 | - | Goods Receipt Tolerances / 입고 허용 오차 설정 |
| Define Reasons for Goods Movements | ECC/S4 | T157H | Reasons for Goods Movements definition / 재고 이동 이유 정의 |
| Set Missing Parts Checking | ECC/S4 | - | Missing Parts Checking / 누락 부품 검사 설정 |

## Invoice Verification (LIV)
| Config Name | System | Table/View | Description |
|------------|--------|-----------|-------------|
| Configure Tolerance Limits (LIV) | ECC/S4 | T169G | Invoice Verification Tolerance Limits / 송장 검증 허용 오차 한도 |
| Define Blocking Reasons (LIV) | ECC/S4 | T169L | Invoice Blocking Reasons definition / 송장 블록 이유 정의 |
| Configure Automatic Settlement | ECC/S4 | - | Automatic Settlement configuration / 자동 정산 설정 |
| Define Tax Codes for Purchasing | ECC/S4 | V_T059Z | Tax Codes for Purchasing definition / 구매용 세금 코드 정의 |
