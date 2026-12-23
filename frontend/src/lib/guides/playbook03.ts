import type { Playbook } from "./types";

// Playbook-03: from a 2D drawing to a 3D model and a check (simulation), and from a 3D model to a
// check and a production drawing, for a two-storey house, a small electronics case and a spur gear.
// Volumes under "확인 기준" are what the kernel returns for docs/samples (tests/test_playbook03_samples.py
// checks them); loads and hand calculations are worked examples, named as such.
export const designFlowPlaybook: Playbook = {
  id: "playbook-03",
  code: "Playbook-03",
  title: "2D 도면 ↔ 3D 모델 ↔ 해석: 2층 주택·소형 전자제품·정밀 기어",
  summary:
    "2D 도면을 열어 3D로 바꾸고 해석하는 흐름과, 3D로 바로 그려 해석한 뒤 2D 제작도면으로 바꾸는 흐름을 2층 주택, 소형 전자제품 케이스, 평기어 9가지 사례로 따라갑니다.",
  audience: "건축·설비 설계자, 제품(기구) 설계자, 기어·정밀 부품 설계자, 2D에서 3D로 넘어가는 실무자",
  chapters: [
    {
      id: "house",
      title: "1. 2층 주택: 평면도에서 층별 3D, 발코니 검토, 다시 도면으로",
      intro:
        "평면도 DXF 한 장에 층별 레이어(1층 벽, 2층 슬래브, 발코니, 2층 벽, 지붕)를 두면, 레이어마다 돌출하고 시작 높이로 층을 쌓아 물량을 바로 읽습니다.",
      scenarios: [
        {
          id: "D-1",
          question: "층별 레이어가 있는 평면도 한 장으로 2층 주택의 3D 매스를 쌓고 콘크리트 물량을 보려면?",
          path: [
            { label: "프로젝트", to: "/projects" },
            { label: "도면 상세(도면 업로드)" },
            { label: "뷰어" },
            { label: "3D Model로 보내기 →" },
            { label: "2D 도면 → 3D Model 생성" },
          ],
          datasets: ["house2f"],
          setup: "프로젝트 안에 도면 하나. 이 평면도는 12 × 8 m, 벽 두께 200 mm이고 2층은 서쪽 8 × 8 m만 올린 형태(동쪽 4 m는 옥상 테라스)입니다.",
          steps: [
            "도면 상세의 도면 업로드로 AXCAD_Sample_House_2F.dxf를 올리고 뷰어를 엽니다.",
            "뷰어 위쪽의 '3D Model로 보내기 →'를 누르면 3D Model 화면에 '2D 도면 → 3D Model 생성' 창이 열립니다.",
            "레이어에서 1F-WALL을 고르고 '닫힌 외곽 전체 선택'을 누릅니다. 바깥·안쪽 사각형의 선 8개가 골라지고, 안쪽 사각형은 구멍(실내)이 됩니다.",
            "길이 방식 길이, 거리 3000, 방향 +Z, 시작 높이 0으로 생성합니다.",
            "왼쪽 '2D → 돌출'로 창을 다시 열어 2F-SLAB(거리 200, 시작 높이 3000), BALCONY(200, 3000), 2F-WALL(2800, 3200), ROOF(200, 6000)를 차례로 만듭니다.",
            "형상을 하나씩 고르고 오른쪽 계측의 부피를 읽습니다.",
          ],
          check:
            "부피는 1F-WALL 23.52 m³, 2F-SLAB 19.2 m³, BALCONY 1.8 m³, 2F-WALL 17.472 m³, ROOF 12.8 m³로 합계 74.8 m³입니다(계측은 mm³로 보여 1F-WALL이 23,520,000,000 mm³). 맨 위 지붕 윗면 높이는 6,200 mm입니다.",
          meaning:
            "벽·슬래브·지붕이 층별 몸체로 나뉘어 콘크리트 부피를 부위별로 읽습니다. 보통 콘크리트 2,400 kg/m³를 곱하면 자중은 약 180 t입니다.",
          decision: "부위별 부피로 레미콘 개략 물량(할증 별도)과 기초 검토에 넘길 자중을 정합니다.",
          tips: [
            "레이어를 '모든 레이어'로 두고 한꺼번에 고르면 같은 자리에 겹친 슬래브·벽 외곽이 서로 닿아 오류가 납니다. 한 번에 한 레이어씩 돌출합니다.",
            "평면도의 문 자리는 벽이 끊겨 닫힌 윤곽이 되지 않습니다. 돌출용 벽 레이어는 문을 메운 외곽으로 따로 두고, 문·창 개구부는 3D에서 스케치와 포켓으로 뚫습니다.",
            "같은 평면을 되풀이하는 층은 가공의 패턴(직선, 간격 0,0,층고)으로 복사해도 됩니다.",
          ],
        },
        {
          id: "D-2",
          question: "1.5 m 내민 발코니 슬래브(외팔보)가 사람 하중에 얼마나 처지고 어디에 응력이 몰리나요?",
          path: [
            { label: "프로젝트", to: "/projects" },
            { label: "도면 상세" },
            { label: "3D Model" },
            { label: "구조 해석" },
          ],
          datasets: ["house2f"],
          setup: "D-1에서 BALCONY 레이어로 만든 몸체(6000 × 1500 × 200 mm, 2층 슬래브 북쪽 끝에 붙음)",
          steps: [
            "3D Model에서 BALCONY 몸체를 고르고 위쪽 '구조 해석'을 엽니다.",
            "해석 종류는 정적, 고정면 앞 (Y−)(슬래브에 붙은 면), 하중면 뒤 (Y+)(내민 끝), 재질 C24 콘크리트를 고릅니다.",
            "검토 하중 예시로 바닥 면적 9 m²에 3 kN/m²를 곱한 27000 N을 넣고 하중 방향 −Z로 둡니다.",
            "요소 크기는 100 mm로 두고 해석한 뒤 '3D에 결과 표시'로 응력·변위 색을 봅니다.",
          ],
          check:
            "최대 변위는 내민 끝(Y+)에, 최대 응력은 고정면(Y−)의 위·아래 모서리에 나옵니다. 끝에 모은 하중으로 본 손 계산(δ = PL³/3EI)은 약 0.29 mm, 고정단 굽힘 응력은 약 1.0 MPa라 해석값이 같은 자릿수인지 비교합니다.",
          meaning:
            "콘크리트는 인장에 약해(휨인장강도 약 0.63√fck ≈ 3.1 MPa) 안전율보다 고정단 위쪽의 인장 응력이 이 값보다 충분히 작은지를 봅니다. 사면체 1차 요소는 두께 방향 요소가 적으면 덜 휘게 나오므로 손 계산과 함께 봅니다.",
          decision: "여유가 크면 두께 200 mm를 유지하고, 모자라면 두께를 늘리거나 받침 보를 더하는 안을 구조 설계자와 정합니다.",
          tips: [
            "간이 해석은 철근을 넣지 않은 선형 탄성 해석입니다. 실제 설계는 KDS 하중·콘크리트 기준으로 구조 기술사가 합니다.",
            "실제 하중은 바닥 전체에 고르게 퍼지므로 끝에 모은 하중은 처짐·응력을 크게 보는 보수적 가정입니다.",
            "지난 해석 목록에서 조건을 바꾼 해석끼리 안전율·변위를 나란히 비교합니다.",
          ],
        },
        {
          id: "D-3",
          question: "3D로 쌓은 주택에서 평면 단면과 입면이 든 2D 도면을 다시 뽑으려면?",
          path: [
            { label: "프로젝트", to: "/projects" },
            { label: "도면 상세" },
            { label: "3D Model" },
            { label: "도면 만들기" },
          ],
          datasets: ["house2f"],
          setup: "D-1에서 만든 5개 몸체가 보이는 3D Model",
          steps: [
            "3D Model 위쪽의 '도면 만들기'를 엽니다.",
            "투상도 정면도·평면도·우측면도·등각도, 용지 A3 가로, 축척은 비워 자동으로 둡니다.",
            "단면 추가로 A-A를 Z = 1500(1층 벽을 1.5 m 높이에서 자른 평면 단면), 한 번 더 눌러 B-B를 X = 6000(건물 가운데 세로 단면)으로 둡니다.",
            "'도면 만들기'를 누릅니다. 이 문서의 최신 리비전은 직접 그린 평면도라 안내가 뜨면 '다음 리비전으로 도면 만들기'를 누릅니다.",
          ],
          check:
            "뷰어에 새 리비전이 열리고 정면·평면·우측면·등각과 단면 A-A(1층 벽 링 해칭), B-B(층별 슬래브·지붕 단면)가 그려집니다. 리비전 목록에는 처음 올린 평면도가 이전 리비전으로 그대로 남습니다.",
          meaning: "2D → 3D → 2D를 한 문서 안에서 리비전으로 이어 가므로, 어느 평면도에서 어떤 도면이 나왔는지 이력으로 남습니다.",
          decision: "단면 위치와 축척을 정해 협의용 도면(평면·입면·단면)으로 내보냅니다.",
          tips: [
            "자동 치수는 바깥 크기와 구멍만 들어갑니다. 실 치수·레벨 표기는 뷰어에서 더합니다.",
            "도면을 다시 만들 때는 '다시 생성 (저장된 설정)'을 누르면 직접 더한 글자·치수는 남고 생성된 선만 다시 그려집니다.",
          ],
        },
      ],
    },
    {
      id: "electronics",
      title: "2. 소형 전자제품 케이스: 외곽 도면에서 케이스, 진동·누름 검토, 제작도면",
      intro:
        "120 × 80 mm 모서리 R8 외곽과 나사 보스 4개가 그려진 도면으로 사출 케이스를 만들고, 내부 팬 진동과의 공진, 누름 하중을 본 뒤 제작도면으로 넘깁니다.",
      scenarios: [
        {
          id: "E-1",
          question: "외곽선과 보스 위치만 있는 2D 도면으로 살 두께 2 mm 케이스를 만들려면?",
          path: [
            { label: "프로젝트", to: "/projects" },
            { label: "도면 상세(도면 업로드)" },
            { label: "뷰어" },
            { label: "3D Model로 보내기 →" },
            { label: "가공 · Boolean" },
          ],
          datasets: ["electronicsCase"],
          setup: "선 4개와 호 4개로 그린 모서리 R8 외곽(CASE-OUTLINE), 보스 외경 Ø7·구멍 Ø2.5 원 8개(CASE-BOSS)",
          steps: [
            "AXCAD_Sample_Electronics_Case.dxf를 올리고 뷰어에서 '3D Model로 보내기 →'를 누릅니다.",
            "레이어 CASE-OUTLINE, '닫힌 외곽 전체 선택'(선·호 8개), 거리 30으로 생성합니다.",
            "가공에서 쉘(두께)을 고르고 대상 형상은 방금 만든 몸체, 벽 두께 2, 여는 면 윗면, 모서리 이음 둥글게로 만듭니다.",
            "'2D → 돌출'로 레이어 CASE-BOSS, '닫힌 외곽 전체 선택'(원 8개), 거리 26, 시작 높이 2로 보스를 만듭니다. 안쪽 원은 나사 구멍이 됩니다.",
            "Boolean에서 연산 합집합, 대상 형상은 쉘 몸체, 도구 형상은 보스 몸체로 합칩니다.",
          ],
          check:
            "부피는 외곽 돌출 286.4 cm³ → 쉘 뒤 40.4 cm³, 보스 4개 3.5 cm³입니다. 합친 몸체는 보스가 모서리 벽에 조금 묻혀 두 값의 합(43.9 cm³)보다 약간 작습니다.",
          meaning: "PC(1,200 kg/m³)로 사출하면 약 52 g입니다. 도면의 선·호가 이어진 외곽이면 따로 폴리선으로 다시 그리지 않아도 됩니다.",
          decision: "살 두께와 보스 크기(외경은 나사 지름의 2~2.5배)를 금형 업체와 맞춰 확정합니다.",
          tips: [
            "사출 빼기 구배는 가공의 구배(1° 안팎)로 옆면에 넣습니다.",
            "외곽과 떨어진 보조선이 있으면 '닫힌 외곽 전체 선택'이 끝점이 이어지지 않은 선을 빼고 고릅니다.",
          ],
        },
        {
          id: "E-2",
          question: "케이스가 안쪽 팬 진동에 공진하지 않는지, 윗면을 눌러도 괜찮은지 보려면?",
          path: [
            { label: "프로젝트", to: "/projects" },
            { label: "도면 상세" },
            { label: "3D Model" },
            { label: "구조 해석" },
          ],
          datasets: ["electronicsCase"],
          setup: "E-1에서 합친 케이스 몸체",
          steps: [
            "케이스 몸체를 고르고 '구조 해석'을 엽니다.",
            "해석 종류 '고유진동수 (3차까지)', 고정면 아래 (Z−), 재질 PC 폴리카보네이트로 해석합니다.",
            "다시 정적으로 바꿔 고정면 아래 (Z−), 하중면 위 (Z+)(벽 윗단), 하중 50 N, 방향 −Z로 해석합니다.",
          ],
          check:
            "고유진동수 해석은 하중 입력 없이 1차·2차·3차 진동수(Hz)를 보여 주고, 지난 해석 목록에 '고유진동수 1차 … Hz'로 남습니다. 정적 해석은 최대 변위·응력·최소 안전율을 보여 줍니다.",
          meaning:
            "안쪽 팬이 3,000 rpm이면 가진 주파수는 50 Hz, 6,000 rpm이면 100 Hz입니다. 1차 진동수가 이 값에서 흔히 20% 이상 떨어져 있어야 공진을 피합니다.",
          decision: "1차 진동수가 팬 주파수에 가까우면 바닥에 리브를 넣거나 나사 고정 위치를 늘려 다시 봅니다.",
          tips: [
            "바닥 전체를 고정한 조건은 실제 나사 4개 고정보다 단단해 진동수가 높게 나옵니다. 안끼리 비교하는 용도로 씁니다.",
            "재질 목록의 PC·ABS 값은 일반 등급의 대표값입니다. 실제 수지의 물성표가 있으면 그 값으로 상세 해석합니다.",
          ],
        },
        {
          id: "E-3",
          question: "2D 도면 없이 3D로 바로 케이스를 그려 사출 업체에 보낼 제작도면까지 만들려면?",
          path: [
            { label: "프로젝트", to: "/projects" },
            { label: "도면 상세" },
            { label: "3D Model" },
            { label: "원시 형상 · 가공 · 도면 만들기" },
          ],
          datasets: [],
          setup: "도면을 올리지 않은 새 도면 문서",
          steps: [
            "원시 형상에서 상자, 가로 X 120, 세로 Y 80, 높이 Z 30, 기준 모서리 0,0,0으로 만듭니다.",
            "가공에서 필렛, 반지름 8, 수직 모서리 (외곽 코너)를 고릅니다.",
            "가공에서 쉘(두께), 벽 두께 2, 여는 면 윗면으로 만듭니다.",
            "'도면 만들기'에서 투상도 정면도·평면도·우측면도·등각도, 용지 A4 가로, 단면 추가 X = 60, 일반 공차 m 보통, 재질 PC로 만듭니다.",
          ],
          check:
            "부피는 E-1의 쉘과 같은 40.4 cm³입니다. 새 리비전에 네 투상도, 단면 A-A(벽·바닥 해칭), 바깥 크기 치수와 일반 공차 주석이 들어갑니다.",
          meaning: "2D 외곽 도면에서 시작하든 3D 원시 형상에서 시작하든 같은 형상과 같은 도면에 이릅니다.",
          decision: "단면 A-A로 살 두께를, 등각도로 형상을 확인시키고 사출 업체에 견적·금형 협의를 요청합니다.",
          tips: [
            "보스는 스케치로 원을 그려 돌출하거나, E-1처럼 보스만 그린 2D 레이어에서 시작 높이 2로 돌출해 합칩니다.",
            "다른 CAD로 넘길 때는 STEP 내보내기를 씁니다.",
          ],
        },
      ],
    },
    {
      id: "gear",
      title: "3. 정밀 기어: 기어 도면에서 3D, 공진·가공 검토, 요목이 든 제작도면",
      intro:
        "모듈 2, 잇수 20, 압력각 20°의 평기어를 2D 기어 도면에서도, 3D 원시 형상에서도 같은 인벌류트로 만들고, 맞물림 주파수와 가공 방법을 본 뒤 요목이 든 도면으로 넘깁니다.",
      scenarios: [
        {
          id: "G-1",
          question: "치형이 선으로 그려진 기어 2D 도면을 3D 기어로 바꾸고 무게를 보려면?",
          path: [
            { label: "프로젝트", to: "/projects" },
            { label: "도면 상세(도면 업로드)" },
            { label: "뷰어" },
            { label: "3D Model로 보내기 →" },
            { label: "2D 도면 → 3D Model 생성" },
          ],
          datasets: ["spurGear"],
          setup: "GEAR 레이어에 치형 선 400개와 축 구멍 Ø10, GEAR-PITCH 레이어에 피치원(보조선)",
          steps: [
            "AXCAD_Sample_Spur_Gear_m2z20.dxf를 올리고 '3D Model로 보내기 →'를 누릅니다.",
            "레이어 GEAR를 고르고 '닫힌 외곽 전체 선택'을 누릅니다. 401개가 골라지고 축 구멍 원은 구멍이 됩니다.",
            "거리 10(이폭)으로 생성하고 계측을 봅니다.",
          ],
          check: "부피는 11.47 cm³(약 11,466 mm³), 바깥 상자는 44 × 44 × 10 mm(이끝원 Ø44)입니다.",
          meaning: "강(7,850 kg/m³)이면 약 90 g입니다. 3D의 평기어 원시 형상(m2, z20, 이폭 10, 축 구멍 반지름 5)으로 만들어도 같은 계산이라 부피가 같습니다.",
          decision: "도면에서 받은 기어를 3D로 바꿔 조립 간섭과 질량을 확인하고, 다음 G-2로 공진·가공을 봅니다.",
          tips: [
            "GEAR-PITCH의 피치원까지 함께 고르면 피치원이 이를 가로질러 '윤곽이 닿거나 교차' 오류가 납니다. 보조선 레이어는 빼고 고릅니다.",
            "치형 선이 아주 많은 도면도 끝점이 이어져 있으면 그대로 돌출됩니다.",
          ],
        },
        {
          id: "G-2",
          question: "3D에서 기어를 바로 만들어 공진 위험과 가공 방법을 보려면?",
          path: [
            { label: "프로젝트", to: "/projects" },
            { label: "도면 상세" },
            { label: "3D Model" },
            { label: "원시 형상 · 구조 해석 · 가공 경로" },
          ],
          datasets: [],
          setup: "도면을 올리지 않은 새 도면 문서",
          steps: [
            "원시 형상에서 형상 '평기어 (인벌류트)', 모듈 m 2, 잇수 z 20, 이폭 10, 축 구멍 반지름 5로 생성합니다.",
            "기어를 고르고 '구조 해석'에서 고유진동수 (3차까지), 고정면 아래 (Z−), 재질 SS400으로 해석합니다.",
            "'가공 경로'에서 형상 인식, 외곽 공구를 고른 뒤 공구 경로 만들기, 절삭 시뮬레이션, G코드 검증 순으로 봅니다.",
          ],
          check:
            "생성 창 아래에 피치원 Ø40 · 이끝원 Ø44 · 이뿌리원 Ø35 mm가 보이고, 계측 부피는 G-1과 같은 11.47 cm³입니다. 고유진동수 해석은 1~3차 진동수를 보여 줍니다.",
          meaning:
            "맞물림 주파수는 잇수 × 회전수 ÷ 60이라 20잇수가 1,500 rpm이면 500 Hz입니다. 고유진동수가 이 값과 그 2·3배에서 떨어져 있어야 소음·진동이 적습니다.",
          decision:
            "이뿌리원에서 이 사이 틈은 약 2.2 mm라 Ø2 이하 엔드밀이 있어야 2.5D 윤곽으로 깎습니다. 시제품은 와이어 방전·소경 엔드밀, 양산은 호빙으로 정합니다.",
          tips: [
            "평기어 창의 맞물림·강도에 상대 잇수 40, 동력 1.5 kW, 회전수 1,500 rpm을 넣으면 중심거리 60 mm, 맞물림 주파수 500 Hz, 이 기어의 Lewis 굽힘응력 약 112 MPa가 나옵니다. '맞물릴 기어도 함께 만들기'로 이가 맞물린 z40 기어를 놓습니다.",
            "기어는 Z축 방향으로만 만들어집니다. 다른 방향이 필요하면 만든 뒤 대칭·패턴이나 조립에서 돌립니다.",
            "축 구멍은 이뿌리원 아래 1 모듈을 남기도록 반지름 한계(m2 z20이면 15.5 mm 미만)가 있습니다.",
          ],
        },
        {
          id: "G-3",
          question: "3D 기어에서 요목이 든 제작도면을 만들려면?",
          path: [
            { label: "프로젝트", to: "/projects" },
            { label: "도면 상세" },
            { label: "3D Model" },
            { label: "도면 만들기" },
          ],
          datasets: [],
          setup: "G-2에서 만든 평기어",
          steps: [
            "'도면 만들기'에서 투상도 정면도·평면도, 용지 A4 가로를 고릅니다.",
            "상세 추가로 평면도, 중심 X 0, 중심 Y 21, 반지름 5, 배율 4를 넣어 이 하나를 키웁니다.",
            "일반 공차 f 정밀, 표면 거칠기 Ra 1.6, 재질 S45C로 만듭니다.",
          ],
          check:
            "도면 왼쪽 위 주석에 '기어 요목: 평기어, 기준 래크 KS B ISO 53 (압력각 20°), 모듈 2, 잇수 20, 피치원 지름 Ø40, 이끝원 지름 Ø44, 이뿌리원 지름 Ø35, 걸치기 이두께 W(k=3) 15.321'이 일반 공차·표면 거칠기와 함께 들어가고, 상세도 A가 그려집니다.",
          meaning: "기어 요목이 3D 형상의 값에서 바로 들어가 도면과 모델의 모듈·잇수가 어긋날 일이 없습니다.",
          decision: "가공 업체에 요목과 정밀도 등급을 함께 보내 견적과 검사 방법(오버핀·걸치기 이두께)을 정합니다.",
          tips: [
            "정밀도 등급(KS B ISO 1328)과 오버핀 치수는 요목에 자동으로 들어가지 않습니다. 뷰어에서 글자로 더합니다.",
            "기어를 패턴·대칭으로 여러 개 만들어도 요목은 기어 원시 형상마다 한 줄씩 들어갑니다.",
          ],
        },
      ],
    },
  ],
  crosswalk: [
    {
      task: "평면도·외곽 도면을 3D로 돌출",
      autocad: "EXTRUDE·PRESSPULL (닫힌 폴리선·영역)",
      fusion: "DXF 삽입 후 스케치 돌출",
      nx: "DXF 가져오기 후 돌출",
      solidworks: "DXF/DWG 가져오기 후 돌출 보스",
      screen: { label: "3D Model로 보내기 →" },
      use: "레이어별로 돌출하고 시작 높이로 층을 쌓음",
    },
    {
      task: "인벌류트 평기어 생성",
      autocad: "AutoCAD Mechanical 스퍼 기어 계산",
      fusion: "SpurGear 스크립트(애드인)",
      nx: "GC 툴킷 원통 기어",
      solidworks: "Toolbox 기어",
      screen: { label: "원시 형상 → 평기어 (인벌류트)" },
      use: "모듈·잇수·이폭·축 구멍으로 생성, 도면에 요목",
    },
    {
      task: "쉘·보스(사출 케이스)",
      autocad: "SOLIDEDIT 셸",
      fusion: "Shell",
      nx: "Shell",
      solidworks: "Shell, Mounting Boss",
      screen: { label: "가공 → 쉘(두께), Boolean" },
      use: "쉘 뒤 보스를 시작 높이로 돌출해 합집합",
    },
    {
      task: "고유진동수(모달) 해석",
      autocad: "해당 없음",
      fusion: "Simulation: Modal Frequencies",
      nx: "Simcenter: Normal Modes (SOL 103)",
      solidworks: "Simulation: Frequency",
      screen: { label: "구조 해석 → 고유진동수" },
      use: "바깥 상자 면 하나를 고정하고 1~3차 진동수 비교",
    },
    {
      task: "3D에서 제작도면",
      autocad: "VIEWBASE (모델 문서화)",
      fusion: "Drawing from Design",
      nx: "Drafting",
      solidworks: "Make Drawing from Part",
      screen: { label: "도면 만들기" },
      use: "투상도·단면·상세도·일반 공차·요목을 새 리비전으로",
    },
  ],
  sources: [
    { title: "KS B ISO 53 원통 기어: 기준 래크 치형", note: "압력각 20°, 이끝 높이 1 m, 이뿌리 높이 1.25 m" },
    { title: "KS B ISO 1328-1 원통 기어 정밀도", note: "정밀도 등급과 측정 항목" },
    { title: "KDS 14 20 10 콘크리트구조 해석과 설계 원리", note: "탄성계수 Ec = 8,500·∛fcm, 휨인장강도 fr = 0.63λ√fck" },
    { title: "Autodesk Fusion features", note: "모델링, 해석(Simulation), 도면", url: "https://www.autodesk.com/products/fusion-360/features" },
    { title: "Siemens NX product design", note: "피처 모델링, 판금, 도면", url: "https://www.siemens.com/en-us/products/designcenter/cad-software/mcad/2d-3d-modeling-product-design/" },
    { title: "SOLIDWORKS top 10 list", note: "Toolbox, Hole Wizard, 도면", url: "https://blogs.solidworks.com/products/solidworks/discover-the-ultimate-solidworks-top-10-list/" },
    { title: "Autodesk AutoCAD features", note: "3D 솔리드, 모델 문서화", url: "https://www.autodesk.com/products/autocad/features" },
    { title: "docs/samples/AXCAD_Sample_House_2F.dxf, AXCAD_Sample_Electronics_Case.dxf, AXCAD_Sample_Spur_Gear_m2z20.dxf", note: "이 권의 연습용 도면(가상 데이터, make_playbook03_samples.py로 생성)" },
  ],
};
