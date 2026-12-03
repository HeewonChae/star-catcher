Tools and models

* Tool: Claude Code 2.1.332 (Claude desktop app 18.19841.1, Code tab)
* Model: Claude Fable 5.2 (`claude-fable-5-2`) for cloning and merging v2; Claude Opus 5.5 (`claude-opus-5-5`) for the v3 upgrade, cover image and video

Prompts
Write the prompts you used, in order. Add a line each time you change the game.

1. Start from the Star Catcher starter template.
2. `https://github.com/HeewonChae/star-catcher.git 이 프로젝트를 작업하고싶어` — cloned the repository and reviewed `main` (v1) and the `v2` branch.
3. `v2를 메인에 머지하고 메인에서 이어서 진행하자` — merged v2 (combo, power-ups, levels, best score) into `main`. Game changed: v1 → v2.
4. `push 해줘` — pushed the merged `main`.
5. `게임 앱을 마음껏 다음 버전으로 업그레이드 시켜주고 RECIPE.md 파일을 추가하고 (위 포멧에 맞게 내용 작성해서 파일 추가해줘) 그리고 video폴더 추가해서 게임 커버에 사용할 이미지와 10초 정도의 소리없는 영상을 만들어줘 영상 사이즈는 5mb 이하로` — game changed: v2 → v3 (fever time, shooting stars, telegraphed meteor showers, dash, per-run missions, local top 5, autopilot demo on the title screen). Added this file, `video/cover.png`, the silent 10-second `video/gameplay.mp4` and the `tools/capture/` recorder.
6. `메인에 푸시하고 v3로 태그해줘 태그내용은 게임 업데이트 내용으로` — pushed `main` and the annotated tag `v3` with the v3 release notes.
