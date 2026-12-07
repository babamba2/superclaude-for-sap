# CO - Controlling SPRO Configuration
# CO - 관리 회계 SPRO 설정

## Enterprise Structure
| Config Name | Table/View | Description |
|------------|-----------|-------------|
| Define Controlling Area | TKA01 | Controlling Area definition / 관리 영역 정의 |
| Assign Company Code to Controlling Area | V_TKA02 | Assign Company Code to Controlling Area / 회사코드를 관리 영역에 배정 |
| Define Number Ranges for Controlling Documents | NRIV | Number Ranges for Controlling Documents / 관리 문서 번호 범위 정의 |
| Maintain Versions | TKA09 | Maintain Versions (Plan/Actual) / 버전 유지 (Plan/Actual) |
| Define Fiscal Year Variant for CO | TKA01 | Fiscal Year Variant for CO definition / CO 회계 연도 변형 정의 |

## Cost Element Accounting
| Config Name | Table/View | Description |
|------------|-----------|-------------|
| Define Primary Cost Element Categories | CSKA | Primary Cost Element Categories definition / 1차 원가 요소 범주 정의 |
| Define Secondary Cost Element Categories | - | Secondary Cost Element Categories definition / 2차 원가 요소 범주 정의 |
| Create Cost Elements Automatically | - | Create Cost Elements Automatically / 원가 요소 자동 생성 |
| Define Cost Element Groups | SETHEADER | Cost Element Groups definition / 원가 요소 그룹 정의 |
| Define Default Account Assignments | V_TKA3A | Default Account Assignments definition / 기본 계정 배정 정의 |

## Cost Center Accounting (CCA)
| Config Name | Table/View | Description |
|------------|-----------|-------------|
| Define Cost Center Types | CSKT | Cost Center Types definition / 원가 센터 유형 정의 |
| Define Cost Center Standard Hierarchy | V_TKA07 | Cost Center Standard Hierarchy definition / 원가 센터 표준 계층 정의 |
| Create Cost Centers | CSKS | Create Cost Centers / 원가 센터 생성 |
| Define Activity Types | CSLT | Activity Types definition / 활동 유형 정의 |
| Define Statistical Key Figures | TKA03 | Statistical Key Figures definition / 통계 주요 수치 정의 |
| Configure Plan/Actual Settlement | - | Plan/Actual Settlement configuration / 계획/실적 정산 설정 |
| Define Assessment Cycles | T811C | Assessment Cycles definition / 배분 사이클 정의 |
| Define Distribution Cycles | T811C | Distribution Cycles definition / 분배 사이클 정의 |

## Internal Orders
| Config Name | Table/View | Description |
|------------|-----------|-------------|
| Define Order Types | V_T003O | Order Types definition / 주문 유형 정의 |
| Define Number Ranges for Orders | NRIV | Number Ranges for Orders / 주문 번호 범위 정의 |
| Define Status Profile for Orders | V_TJ30 | Status Profile for Orders definition / 주문 상태 프로파일 정의 |
| Define Settlement Profiles | TKB1A | Settlement Profiles definition / 정산 프로파일 정의 |
| Define Planning Profiles | TKA50 | Planning Profiles definition / 계획 프로파일 정의 |
| Configure Budget Management | TBP1C | Budget Management configuration / 예산 관리 설정 |
| Define Order Groups | SETHEADER | Order Groups definition / 주문 그룹 정의 |

## Product Costing (CO-PC)
| Config Name | Table/View | Description |
|------------|-----------|-------------|
| Define Costing Types | TCK01 | Costing Types definition / 원가 계산 유형 정의 |
| Define Valuation Variants | TCK05 | Valuation Variants definition / 평가 변형 정의 |
| Define Costing Variants | TCK03 | Costing Variants definition / 원가 계산 변형 정의 |
| Define Overhead Groups | TCK14 | Overhead Groups definition / 간접비 그룹 정의 |
| Define Overhead Keys | TKZSL | Overhead Keys definition / 간접비 키 정의 |
| Configure Costing Sheet | T683 | Costing Sheet configuration / 원가 계산 시트 설정 |
| Define Results Analysis Keys | TKKAA | Results Analysis Keys definition / 결과 분석 키 정의 |

## Profitability Analysis (CO-PA)
| Config Name | Table/View | Description |
|------------|-----------|-------------|
| Define Operating Concern | TKEB | Operating Concern definition / 손익 분석 영역 정의 |
| Assign Operating Concern to Controlling Area | TKA01 | Assign Operating Concern to Controlling Area / 손익 분석 영역을 관리 영역에 배정 |
| Define Characteristics | TKEF | Characteristics definition / 특성 정의 |
| Define Value Fields | TKEF | Value Fields definition / 금액 필드 정의 |
| Define PA Transfer Structure | TKEVS | PA Transfer Structure definition / PA 전송 구조 정의 |
| Configure Profitability Report | - | Profitability Report configuration / 수익성 보고서 설정 |
