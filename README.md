# AutoTessell

STL 형상을 넣으면 OpenFOAM `polyMesh`용 체적 격자를 자동으로 만드는 Windows 데스크톱 프로그램입니다.
An automatic volume mesher for Windows that turns an STL surface into an OpenFOAM `polyMesh`.

**소개 페이지:** https://autotessell.younglinyoo.org

## 다운로드 / Download

[최신 릴리스 / Latest release](https://github.com/younglin90/autotessell-releases/releases/latest) → `AutoTessell_<버전>_x64-setup.exe`

- Windows 10 / 11 (x64)
- 각 릴리스 노트에 설치 파일의 SHA-256이 적혀 있습니다.

### "Windows의 PC 보호" 경고가 뜨면

설치 파일에 아직 코드 서명이 없어 SmartScreen이 경고를 띄웁니다. **추가 정보 → 실행**을 누르면 설치됩니다.
The installer is not code-signed yet; choose **More info → Run anyway** on the SmartScreen prompt.

## 할 수 있는 것 / Features

- 격자 계열: tetrahedral, hex-dominant, polyhedral
- 경계층(BL): 층 수·첫 층 두께·성장률, 면 그룹별 선택
- 출력: OpenFOAM `constant/polyMesh`
- 품질 지표(비직교성·왜곡도) 막대 그래프, 셀 종류별 개수
- OpenMP 스레드 / MPI 프로세스 병렬 (MPI는 MS-MPI 설치 시)

## 문제 보고 / Feedback

- 격자 생성이 실패하면 앱이 버그 리포트를 보낼지 물어봅니다.
- 이 저장소의 [Issues](https://github.com/younglin90/autotessell-releases/issues)에 남겨도 됩니다.

## 이용 조건

무료로 사용할 수 있습니다. 소스 코드는 공개하지 않으며, 이 저장소는 설치 파일 배포용입니다.
Free to use. Source code is not published; this repository only hosts the installers.
