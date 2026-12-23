import type { Playbook } from "./types";

// Playbook-02: building and facility works on 2D plans (office layout, interior renovation, factory
// air conditioning, SMT cleanroom) and where users of other CAD tools find the same job in AX-CAD.
// Quantities quoted under "확인 기준" are what compute_qto returns for docs/samples
// (tests/test_playbook02_samples.py checks them); design figures are worked examples, named as such.
export const facilityPlaybook: Playbook = {
  id: "playbook-02",
  code: "Playbook-02",
  title: "사무실·인테리어·공장 설비 공사와 CAD 기능 대응",
  summary:
    "사무실 레이아웃 변경, 인테리어 리노베이션, 공장 시스템 에어컨 증설, SMT 클린룸 설치를 평면도 수량산출로 풀고, 오토캐드·퓨전·NX·솔리드웍스에서 하던 일을 AX-CAD 어디서 하는지 10가지 사례로 짚습니다.",
  audience: "인테리어·설비 견적 담당자, 공장 시설·생산기술 담당자, 다른 CAD에서 옮겨 오는 설계자",
  chapters: [
    {
      id: "office",
      title: "1. 사무실 레이아웃 변경",
      intro:
        "같은 도면의 변경 전·후 개정을 비교하면 칸막이·문·실을 철거, 신설, 유지로 나눠 셉니다. 철거비와 신설비를 따로 낼 수 있습니다.",
      scenarios: [
        {
          id: "L-1",
          question: "회의실·임원실을 회의실 2개와 포커스룸으로 바꾸면 무엇을 철거하고 무엇을 새로 세우나요?",
          path: [
            { label: "프로젝트", to: "/projects" },
            { label: "도면 상세(변경 전·후 개정)" },
            { label: "뷰어" },
            { label: "공사 견적 (수량산출)" },
          ],
          datasets: ["officeBefore", "officeAfter"],
          setup: "기준정보에 칸막이·문·바닥 마감 공종 단가가 든 활성 버전",
          steps: [
            "견적 도면을 하나 만들고 변경 전 도면을 올려 개정 A로 둡니다.",
            "같은 도면에 변경 후 도면을 올려 개정 B를 만듭니다.",
            "개정 B 뷰어에서 공사 견적 (수량산출)을 열고 기존 도면에 개정 A를 고릅니다.",
            "층고 2700을 넣고 철거·신설·유지 수량을 확인한 뒤 공사 견적을 만듭니다.",
          ],
          check:
            "칸막이 신설 12 m · 철거 6 m · 유지 18 m, 문 신설 3개 · 철거 2개, 실 신설 3개 · 철거 2개, 변경 후 실 면적 합계 174.25㎡가 나옵니다.",
          meaning:
            "철거·신설·유지가 도면 형상으로 나뉘므로, 같은 자리에 다시 세우는 칸막이는 유지로 남고 공사비에 들어가지 않습니다.",
          decision: "철거 수량과 신설 수량을 따로 견적해 공사 범위를 고객과 확정합니다.",
          tips: [
            "실이 새로 나뉘면 스프링클러 헤드·감지기 배치를 소방 설계자와 확인합니다. 칸막이 변경만 다루는 별도 규정은 법령 원문과 관할 소방서로 확인합니다.",
            "공용 면적을 포함한 1인당 업무공간 8.5㎡ 제안(신상희·문수영, 2014)을 쓰면 174㎡는 약 20명 규모입니다. 회사 기준이 있으면 그 기준을 씁니다.",
            "실 면적은 실 레이어(A-AREA 등)의 닫힌 외곽선이 있어야 나옵니다. 벽 선만 있는 도면은 실 외곽을 먼저 그립니다.",
          ],
        },
        {
          id: "L-2",
          question: "새로 세우는 칸막이의 도장·마감 면적은 어떻게 뽑나요?",
          path: [
            { label: "기준정보", to: "/admin/master-data" },
            { label: "G1 엑셀 9_공종단가 시트" },
          ],
          datasets: ["officeAfter"],
          setup: "공종 단가에 수량식 new_partition_length_m × height_m × 2 (양면) 를 넣은 칸막이 마감 항목",
          steps: [
            "G1 엑셀 9_공종단가 시트의 칸막이 마감 행에 수량식을 적고, 새 초안 버전으로 가져와 확정합니다.",
            "L-1처럼 공사 견적을 만들 때 층고 2700을 넣습니다.",
            "견적 라인에서 마감 면적과 계산 근거를 확인합니다.",
          ],
          check: "신설 칸막이 12 m × 층고 2.7 m = 32.4㎡, 양면이면 64.8㎡가 됩니다.",
          meaning: "길이·면적·개수 같은 도면 수량에 층고를 곱해 벽 면적 공종으로 바꿉니다. 수량식이 근거로 남습니다.",
          decision: "도장·석고보드처럼 면적 단위 공종은 양면 여부와 손실률을 수량식에 명시합니다.",
          tips: ["수량식에서 쓸 수 있는 이름은 room_area_m2, partition_length_m, new_partition_length_m, door_count, height_m 등입니다."],
        },
      ],
    },
    {
      id: "renovation",
      title: "2. 인테리어 리노베이션",
      intro:
        "받은 도면에 실 외곽선이 없거나 레이어 이름이 회사 규칙과 다르면 수량이 0이나 한 덩어리로 나옵니다. 실 외곽, 레이어 규칙, 도면 객체 규칙으로 맞춥니다.",
      scenarios: [
        {
          id: "N-1",
          question: "아파트 평면도로 수량산출을 했는데 실 면적이 0으로 나오면?",
          path: [
            { label: "프로젝트", to: "/projects" },
            { label: "뷰어" },
            { label: "공사 견적 (수량산출)" },
          ],
          datasets: ["apartment84"],
          steps: [
            "샘플 아파트 평면도로 공사 견적 (수량산출)을 엽니다.",
            "문·창은 잡히지만 실이 0개인 것을 확인합니다.",
            "실마다 A-AREA 레이어에 닫힌 외곽선을 그리고 실 이름 글자를 그 안에 둔 뒤 저장합니다.",
            "새 개정에서 다시 산출해 실별 면적을 확인합니다.",
          ],
          check: "기본 규칙에서 문 6개, 창 3개가 잡히고, 실 외곽선이 없어 실 0개입니다.",
          meaning: "실 면적은 벽 선이 아니라 실 레이어의 닫힌 외곽선에서 계산됩니다. 바닥·천장 마감 수량의 근거가 됩니다.",
          decision: "받은 도면에 실 외곽이 없으면 견적 전에 실 외곽선을 그려 새 개정으로 저장합니다.",
          tips: [
            "회사마다 다른 레이어 이름은 G1 엑셀 5_레이어 시트(용도별 레이어명 패턴)로 더합니다. 용도별로 따로 바뀌어 나머지는 기본 규칙을 씁니다.",
            "가구(A-FURN)처럼 기본 규칙에 없는 레이어는 수량에 들어가지 않습니다.",
          ],
        },
        {
          id: "N-2",
          question: "사무실 조명과 천장형 냉난방기를 품목별로 따로 세려면?",
          path: [
            { label: "기준정보", to: "/admin/master-data" },
            { label: "G1 엑셀 15_도면객체 시트" },
          ],
          datasets: ["office150"],
          steps: [
            "샘플 사무실 평면도로 수량산출을 하면 조명·분전반·냉난방기가 기구 하나로 합쳐 잡히는 것을 확인합니다.",
            "15_도면객체 시트에 블록 패턴 *LED_PANEL*, *HVAC_FCU* 의 개수 행을 하나씩 만들어 새 버전으로 가져옵니다.",
            "다시 산출해 품목별 수량을 확인합니다.",
          ],
          check: "기본 규칙은 E-LTNG·M-HVAC 블록을 기구 7개(조명 4개, 분전반 1개, 냉난방기 2대)로 셉니다. 도면 객체 규칙을 더하면 LED 조명 4개, 천장형 냉난방기 2대가 따로 잡힙니다.",
          meaning: "레이어는 같은 층에 섞인 객체를 나누지 못합니다. 블록 이름 규칙은 품목별로 셉니다.",
          decision: "교체 품목마다 도면 객체 규칙을 두고 공종 단가와 연결합니다.",
          tips: ["오토캐드의 COUNT·데이터 추출로 세던 블록 개수가 여기서는 견적 근거로 바로 이어집니다."],
        },
      ],
    },
    {
      id: "hvac",
      title: "3. 공장 시스템 에어컨 용량 증설",
      intro:
        "실내기를 더할 때는 배관·전기 공사량과 함께 실외기 용량이 남는지를 먼저 봅니다. 부하 계산은 ASHRAE 방식(열평형법·RTS) 같은 공학 계산으로 합니다.",
      scenarios: [
        {
          id: "H-1",
          question: "SMT 라인에 천장형 실내기 2대를 더 달면 배관과 기구 공사량은?",
          path: [
            { label: "프로젝트", to: "/projects" },
            { label: "도면 상세(현재·증설 개정)" },
            { label: "뷰어" },
            { label: "공사 견적 (수량산출)" },
          ],
          datasets: ["factoryBefore", "factoryAcAfter"],
          setup: "실내기 레이어 FIX-AC(기구)와 냉매배관 레이어 P-REFR(배관)는 기본 레이어 규칙으로 잡힘",
          steps: [
            "현재 공장 도면을 개정 A, 증설 도면을 개정 B로 올립니다.",
            "개정 B에서 공사 견적 (수량산출)을 열고 기존 도면에 개정 A를 고릅니다.",
            "기구와 배관의 신설·유지 수량을 확인합니다.",
          ],
          check: "실내기 신설 2대 · 유지 4대, 냉매배관 신설 13.75 m · 유지 42.5 m가 나옵니다.",
          meaning: "증설분만 신설로 잡히므로 기존 설비를 다시 견적하지 않습니다.",
          decision: "신설 배관 길이가 제조사 허용 배관 길이·높이차 안에 드는지 기술자료로 확인합니다.",
          tips: [
            "드레인 배관과 전원 배선도 같은 방식으로 레이어(배관 P-*, 전선 E-POWR*)를 나눠 그리면 따로 셉니다.",
            "공장 가동 중 공사는 생산 일정과 겹치지 않게 공정표를 함께 냅니다.",
          ],
        },
        {
          id: "H-2",
          question: "실외기는 그대로 두고 실내기만 늘려도 되나요?",
          path: [
            { label: "프로젝트", to: "/projects" },
            { label: "공사 견적 결과(기구 수)" },
          ],
          datasets: ["factoryAcAfter"],
          data: "예시 용량: 실내기 1대 11.2 kW, 실외기 45 kW (실제 값은 설치 제품 사양으로 바꿈)",
          steps: [
            "H-1의 기구 수(유지 4대, 신설 2대)를 확인합니다.",
            "조합비 = 실내기 정격용량 합 ÷ 실외기 정격용량 × 100 으로 계산합니다.",
            "제조사가 정한 운전 범위와 비교합니다.",
          ],
          check: "증설 전 44.8 kW ÷ 45 kW = 99.6%, 증설 후 67.2 kW ÷ 45 kW = 149%로 LG Multi V 운전 범위 50~130%를 넘습니다.",
          meaning: "조합비가 범위를 넘으면 시스템이 시운전되지 않습니다. 부하 다양성이 있어도 상한은 지켜야 합니다.",
          decision: "실외기를 키우거나, 증설 실내기를 별도 계통으로 묶는 안을 견적에 함께 냅니다.",
          tips: [
            "1 냉동톤(RT) = 3.517 kW 입니다. 도면·견적의 단위를 하나로 맞춥니다.",
            "SMT 리플로우·장비 발열은 사람·조명 부하보다 큽니다. 장비 발열 자료로 부하를 다시 계산합니다.",
          ],
        },
      ],
    },
    {
      id: "cleanroom",
      title: "4. 미세 SMT 공정 클린룸 설치",
      intro:
        "클린룸 등급(ISO 14644-1)은 입자 농도 기준이고, 풍량·환기 횟수는 발주처가 정합니다. 칸막이(패널)·FFU·덕트·출입문 수량은 평면도에서, 풍량은 계산으로 맞춥니다.",
      scenarios: [
        {
          id: "K-1",
          question: "SMT 라인 일부를 ISO 7 클린룸과 전실로 바꾸면 공사량은?",
          path: [
            { label: "프로젝트", to: "/projects" },
            { label: "도면 상세(현재·클린룸 개정)" },
            { label: "뷰어" },
            { label: "공사 견적 (수량산출)" },
          ],
          datasets: ["factoryBefore", "factoryCleanroomAfter"],
          steps: [
            "현재 공장 도면을 개정 A, 클린룸 도면을 개정 B로 올립니다.",
            "개정 B에서 공사 견적 (수량산출)을 열고 기존 도면에 개정 A를 고릅니다.",
            "실별 면적과 칸막이·문·기구·덕트 신설 수량을 확인합니다.",
          ],
          check:
            "패널 칸막이 신설 21 m, 실 신설 3개(클린룸 117.71㎡, 전실 8.41㎡, 지원구역 168.31㎡)와 철거 1개(SMT 라인 296.51㎡), 문 신설 2개, FFU 신설 8대, 리턴 덕트 7 m가 나옵니다.",
          meaning: "기존 SMT 라인 실이 세 실로 나뉘므로 실 단위 마감·청소 범위가 바뀝니다.",
          decision: "패널 면적(신설 21 m × 층고)과 FFU 대수로 클린룸 공사비를 먼저 잡고, 공조 계통은 H-2처럼 따로 검토합니다.",
          tips: [
            "기구 수에는 기존 실내기 4대와 FFU 8대가 함께 들어갑니다. 품목별로 나누려면 N-2처럼 도면 객체 규칙을 씁니다.",
            "청정 구역과 비청정 구역의 등급 차가 크거나 클린룸이 일반 공간에 둘러싸이면 전실(에어록)을 둡니다(ASHRAE 클린룸 지침).",
          ],
        },
        {
          id: "K-2",
          question: "ISO 7 클린룸에 FFU를 몇 대 달아야 하나요?",
          path: [
            { label: "프로젝트", to: "/projects" },
            { label: "공사 견적 결과(실별 면적)" },
          ],
          datasets: ["factoryCleanroomAfter"],
          data: "예시 사양: 층고 2.7 m, 환기 횟수 30회/h, FFU 1대 1,200 m³/h (발주처 사양과 제품 자료로 바꿈)",
          steps: [
            "K-1에서 클린룸 실 면적 117.71㎡를 확인합니다.",
            "필요 풍량 = 면적 × 층고 × 환기 횟수로 계산합니다.",
            "FFU 대수 = 필요 풍량 ÷ FFU 1대 풍량, 올림으로 정하고 도면의 FFU 수와 비교합니다.",
          ],
          check: "117.71㎡ × 2.7 m × 30회 = 약 9,535 m³/h, FFU 1,200 m³/h 기준 8대로 도면의 FFU 8대와 같습니다.",
          meaning: "ISO 14644-1은 풍량을 정하지 않으므로 환기 횟수·풍속은 발주처 사양이 근거입니다. ISO 8은 약 20회/h, ISO 7은 그보다 훨씬 높게 잡는 것이 보통입니다.",
          decision: "발주처의 환기 횟수와 차압 기준을 받아 FFU 대수와 패널 사양을 확정합니다.",
          tips: [
            "문을 사이에 둔 실 간 차압은 0.04 in.wc(약 10 Pa) 이상을 유지하는 것이 일반적입니다.",
            "부품 습기 관리(IPC/JEDEC J-STD-033)의 바닥 수명은 30°C·60%RH 이하 조건 기준입니다. MSL 3 부품은 168시간입니다.",
            "정전기 관리는 ANSI/ESD S20.20, IEC 61340-5-1 체계로 바닥·작업대 접지를 함께 계획합니다.",
          ],
        },
      ],
    },
    {
      id: "cad-tools",
      title: "5. 다른 CAD에서 하던 일을 AX-CAD에서",
      intro: "오토캐드·퓨전·NX·솔리드웍스 사용자가 자주 쓰는 기능을 AX-CAD 화면과 짝지었습니다. 전체 대응표는 이 권 끝에 있습니다.",
      scenarios: [
        {
          id: "X-1",
          question: "오토캐드에서 COUNT·데이터 추출로 하던 블록 개수와 레이어별 길이 집계는 어디서 하나요?",
          path: [
            { label: "프로젝트", to: "/projects" },
            { label: "뷰어" },
            { label: "공사 견적 (수량산출)" },
          ],
          datasets: ["factoryCleanroomAfter"],
          steps: [
            "도면을 올리고 공사 견적 (수량산출)을 엽니다.",
            "역할별(벽·칸막이·문·창·기구·덕트·배관·전선) 개수와 길이를 봅니다.",
            "도면에서 보기로 집계된 객체를 강조해 확인합니다.",
          ],
          check: "샘플 클린룸 도면에서 칸막이 61 m, 기구 12개, 덕트 7 m, 배관 42.5 m가 한 화면에 나옵니다.",
          meaning: "집계 결과가 표로 끝나지 않고 공종 단가와 연결돼 견적 라인의 근거가 됩니다.",
          decision: "오토캐드 데이터 추출 표로 하던 수량 검토를 수량산출 화면으로 옮깁니다.",
          tips: ["오토캐드 데이터 추출은 블록 속성 표와 레이어별 길이 합계를 만듭니다. 같은 일을 여기서는 레이어 규칙과 도면 객체 규칙이 맡습니다."],
        },
        {
          id: "X-2",
          question: "솔리드웍스·NX·퓨전에서 만든 부품을 받아 견적과 도면으로 이어 가려면?",
          path: [
            { label: "프로젝트", to: "/projects" },
            { label: "도면(3D 모델부터)" },
            { label: "3D 모델" },
          ],
          datasets: [],
          data: "다른 CAD에서 내보낸 STEP 파일",
          steps: [
            "새 도면을 3D 모델부터로 만들고 STEP 가져오기로 부품을 엽니다.",
            "부피·질량을 확인하고 필요한 가공 형상(구멍·모따기)을 더합니다.",
            "3D 견적을 만들고, 도면 만들기로 2D 도면을 냅니다.",
          ],
          check: "가져온 몸체의 부피·질량이 보이고, 견적과 도면이 같은 모델을 원천으로 만들어집니다.",
          meaning: "STEP은 형상만 옮기므로 원래 CAD의 피처 이력·구성(Configurations)은 따라오지 않습니다.",
          decision: "설계 변경이 잦은 부품은 원래 CAD에서 고치고 STEP을 다시 받는 흐름을 정합니다.",
          tips: ["판금 부품은 원래 CAD에서 전개 DXF를 받아 2D 판금 견적(Playbook-01 Q-1)으로 내는 편이 빠를 수 있습니다."],
        },
      ],
    },
  ],
  crosswalk: [
    {
      task: "평면도 작도·레이어 관리",
      autocad: "레이어 표준·CAD 표준 검사, 동적 블록",
      fusion: "2D 스케치",
      nx: "스케치",
      solidworks: "스케치",
      screen: { label: "캐드 메뉴", to: "/cad" },
      use: "새 도면을 열어 표준 레이어로 작도",
    },
    {
      task: "블록 개수·레이어별 길이 집계",
      autocad: "COUNT, 데이터 추출",
      fusion: "해당 없음(3D 부품 중심)",
      nx: "해당 없음(3D 부품 중심)",
      solidworks: "해당 없음(3D 부품 중심)",
      screen: { label: "공사 견적 (수량산출)" },
      use: "뷰어에서 수량산출, G1 15_도면객체로 품목 분리",
    },
    {
      task: "개정 비교(철거·신설)",
      autocad: "DWG 비교, Xref 비교",
      fusion: "클라우드 버전 관리",
      nx: "해당 없음",
      solidworks: "해당 없음",
      screen: { label: "프로젝트", to: "/projects" },
      use: "도면 상세의 개정 이력, 공사 견적의 기존 도면 선택",
    },
    {
      task: "PDF 도면 위에 따라 그리기",
      autocad: "PDF 가져오기·언더레이",
      fusion: "캔버스(이미지 삽입)",
      nx: "해당 없음",
      solidworks: "스케치 그림",
      screen: { label: "언더레이 패널(뷰어)" },
      use: "PDF·DWFx를 바탕에 깔고 작도",
    },
    {
      task: "설비 덕트·배관 물량",
      autocad: "MEP 툴셋(덕트·배관 객체)",
      fusion: "해당 없음",
      nx: "라우팅",
      solidworks: "라우팅(Premium)",
      screen: { label: "공사 견적 (수량산출)" },
      use: "덕트(M-DUCT*)·배관(P-*)·전선(E-POWR*) 길이",
    },
    {
      task: "3D 부품 모델링",
      autocad: "해당 없음(2D 중심)",
      fusion: "파라메트릭 모델링(돌출·회전·로프트·스윕)",
      nx: "피처 모델링 + 동기식 모델링",
      solidworks: "FeatureManager, Hole Wizard, 구성",
      screen: { label: "3D 모델" },
      use: "스케치 → 돌출·회전 → 구멍·모따기",
    },
    {
      task: "판금 설계와 전개",
      autocad: "해당 없음",
      fusion: "판금, 전개 DXF, 절단 전략",
      nx: "판금 설계(재질·굽힘 데이터)",
      solidworks: "판금(Sheet Metal)",
      screen: { label: "3D 모델" },
      use: "판금 베이스·플랜지, 전개 DXF, 판금 견적",
    },
    {
      task: "도면 생성·출력",
      autocad: "시트 세트 관리자",
      fusion: "3D 연동 도면",
      nx: "도면 작성(Drafting)",
      solidworks: "도면(Drawings)",
      screen: { label: "3D 모델 > 도면 만들기" },
      use: "투상도·단면·치수·표제란, PDF 출력",
    },
    {
      task: "조립·부품표",
      autocad: "블록 속성 데이터 추출",
      fusion: "조립·부품표",
      nx: "대형 조립 설계",
      solidworks: "간섭 검사, BOM",
      screen: { label: "BOM" },
      use: "도면 블록·3D 조립에서 BOM, ERP 업로드 파일",
    },
  ],
  sources: [
    { title: "ASHRAE Handbook—HVAC Applications, Ch.19 Clean Spaces", note: "ISO 등급과 풍량, 차압, 에어록 기준", url: "https://handbook.ashrae.org/Handbooks/A19/IP/a19_ch19/a19_ch19_ip.aspx" },
    { title: "LG Multi V IV Engineering Manual: System Combination Ratio", note: "조합비 정의와 운전 범위 50~130%", url: "https://www.manualslib.com/manual/1178479/Lg-Multi-Iv.html?page=106" },
    { title: "LG HVAC sizing guide", note: "부하 계산 절차, 1 RT = 3.517 kW", url: "https://www.lg.com/global/business/insights/hvac/blog/hvac-sizing-guide/" },
    { title: "IPC/JEDEC J-STD-033 MSD storage (SMTnet)", note: "바닥 수명 조건 30°C·60%RH, MSL별 시간", url: "https://smtnet.com/library/files/upload/01-ipc-jedec-j-std-033-msd-storage.pdf" },
    { title: "SMT와 ESD 제어 기술 2 (헬로티)", note: "ANSI/ESD S20.20, IEC 61340-5-1", url: "https://www.hellot.net/news/article.html?no=25151" },
    { title: "찾기쉬운 생활법령: 소방시설기준의 특별한 적용", note: "증축·용도변경 때 소방 기준 적용 범위", url: "https://www.easylaw.go.kr/CSA/template/hwp/csm/1574/3-1-2-3/parsed/content.view.html" },
    { title: "신상희·문수영, 현장조사를 통한 1인당 업무공간의 적정 면적 제안, 대한건축학회논문집 30(8), 2014", note: "1인당 8.5㎡ 제안", url: "https://koreascience.kr/article/JAKO201426059106221.page?lang=ko" },
    { title: "노광철, 클린룸 에너지절감 핵심 기술, 공기청정기술 29(4), 2016", note: "FFU 운전 대수, 환기 횟수 절감", url: "https://koreascience.kr/article/JAKO201654942433356.pdf" },
    { title: "Autodesk AutoCAD features", note: "COUNT, 데이터 추출, 레이어 표준, 시트 세트, PDF 언더레이, MEP 툴셋", url: "https://www.autodesk.com/products/autocad/features" },
    { title: "Autodesk: AutoCAD Data Extraction", note: "블록 속성 표, 레이어별 길이 합계", url: "https://www.autodesk.com/blogs/autocad/data-extraction-exploring-features-benefits-autocad/" },
    { title: "Autodesk Fusion features", note: "파라메트릭 모델링, 판금, 도면, CAM, 해석", url: "https://www.autodesk.com/products/fusion-360/features" },
    { title: "Siemens NX product design", note: "조립 설계, 피처·동기식 모델링, 판금", url: "https://www.siemens.com/en-us/products/designcenter/cad-software/mcad/2d-3d-modeling-product-design/" },
    { title: "SOLIDWORKS top 10 list", note: "구성, Hole Wizard, 간섭 검사, FeatureManager", url: "https://blogs.solidworks.com/products/solidworks/discover-the-ultimate-solidworks-top-10-list/" },
    { title: "docs/samples/AXCAD_Sample_Office_Layout_*.dxf, AXCAD_Sample_Factory_*.dxf", note: "이 권의 연습용 평면도(가상 데이터)" },
  ],
};
