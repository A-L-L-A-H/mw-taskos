# Changelog

All notable changes to **TaskOS: Buku Gambar 24 Crayon (`@moonwitness/plan-taskos`)** are documented in this file.

## [1.3.0](https://github.com/A-L-L-A-H/mw-taskos/compare/plan-taskos-v1.2.1...plan-taskos-v1.3.0) (2026-12-04)


### Features

* **brain:** implement SQLite/D1/Turso storage adapter abstraction and deterministic build tests ([de2fa08](https://github.com/A-L-L-A-H/mw-taskos/commit/de2fa0886ce4a19b4bbdd61d016a7aa5a11c9bbe))
* initial commit of @moonwitness/plan-taskos Cognitive WorkGraph OS SDK ([96feaa4](https://github.com/A-L-L-A-H/mw-taskos/commit/96feaa4fd793dd24237bc39fa8bfac41f355a9ce))
* **mesh,mcp:** add global cross-project mesh, unified magpie runner MCP, and zero-cron mesh wait ([dc19409](https://github.com/A-L-L-A-H/mw-taskos/commit/dc1940985460d0e8a7dcf383538af53a72acf9b6))
* **mesh,ui:** layer-2 push wakeup, blocking wait MCP, Observatory Mesh/Jobs UI ([1cea77b](https://github.com/A-L-L-A-H/mw-taskos/commit/1cea77b29dc7a9f49ed701e4c8ad965cc653540b))
* release federated TaskOS, GitHub poller, bukugambarlangit/worker & chalkboard UI ([#28](https://github.com/A-L-L-A-H/mw-taskos/issues/28)) ([fc43462](https://github.com/A-L-L-A-H/mw-taskos/commit/fc434629bffa4ecd4bcce55591b0d8a0ad4a8d9b))
* **sync:** roll out unified plan-taskos MCP to JSON and TOML coding agents ([0b7ad88](https://github.com/A-L-L-A-H/mw-taskos/commit/0b7ad88309a214c941423abb15b5c7baa5ffc09b))
* **ui:** rename Riot stage to Activity View and tokenize type scale ([684b250](https://github.com/A-L-L-A-H/mw-taskos/commit/684b250ff91e17626532257327da41f840e50eee))
* **validator:** enforce V30 realistic verify command policy ([8c3d548](https://github.com/A-L-L-A-H/mw-taskos/commit/8c3d548d6e8a685f76a3305e178753616aa81f5b))
* vendor-neutral Cognitive WorkGraph OS SDK ([5905701](https://github.com/A-L-L-A-H/mw-taskos/commit/5905701ea5a54c9b489b8d9e5abc16a5353896a8))


### Bug Fixes

* align release and MCP contract documentation ([bdb479d](https://github.com/A-L-L-A-H/mw-taskos/commit/bdb479d20cec5a71db1361aa5574f8b93533cb41))
* **ci:** complete R0 release hardening ([7a47260](https://github.com/A-L-L-A-H/mw-taskos/commit/7a47260154d5b82b48a8435e795050bd7f14a24d))
* **ci:** restore gitleaks CLI, self-contained tsconfig, and dev triggers ([765d253](https://github.com/A-L-L-A-H/mw-taskos/commit/765d25312f2564e7b8eaba4eadda6c9450866469))
* **ci:** target current main SHA and main CI checks in release workflow ([8c2cf46](https://github.com/A-L-L-A-H/mw-taskos/commit/8c2cf462c55a6a2003d7f79d7fa33eef2b54a014))
* enforce single source of truth for version consistency ([0605642](https://github.com/A-L-L-A-H/mw-taskos/commit/06056422c1911c4f76ecb2d7df208d60966882d7))
* harden CI CSS and version guards ([360b845](https://github.com/A-L-L-A-H/mw-taskos/commit/360b845048ea17e6216117774ece209c321dbdda))
* make CI guards cross-platform ([559c1ec](https://github.com/A-L-L-A-H/mw-taskos/commit/559c1ec00417a7939c339a0e630f0fa9b3362367))
* **package:** restore full package.json from merge conflict ([43225ce](https://github.com/A-L-L-A-H/mw-taskos/commit/43225ce261ae011ad3418f7080f264773c158c78))
* **plan-taskos:** port root CLI build guard from mw-xv ([c365bba](https://github.com/A-L-L-A-H/mw-taskos/commit/c365bba8162bc6c0b2d96e78231c82b2800928ac))
* **release:** align release manifest with canonical 1.2.0 ([52726c3](https://github.com/A-L-L-A-H/mw-taskos/commit/52726c35559e2dd2444baa67954cede29ab45713))
* **release:** arm CI gate by check name and stop self re-dispatch ([9378197](https://github.com/A-L-L-A-H/mw-taskos/commit/93781978d4c35878ad2ff96aecea9cf8aa4fbce3))
* **release:** restore package integrity at 1.2.1 ([86258d6](https://github.com/A-L-L-A-H/mw-taskos/commit/86258d62e6f60d4a5cf75af45612498b3c146681))
* **swarm:** keep skill sync alive when a target path is a stale file ([55c4b9f](https://github.com/A-L-L-A-H/mw-taskos/commit/55c4b9fd4c662a75fcc6670b66eded13439d1166))
* **taskos:** harden evidence validation and proof checks ([6a4ce96](https://github.com/A-L-L-A-H/mw-taskos/commit/6a4ce96dd4477696de44883f84bdd4b296d1dbfd))
* **taskos:** raise verification timeout to 300s ([67366fa](https://github.com/A-L-L-A-H/mw-taskos/commit/67366fad5d72d799c7eeb536652f3277b38346e7))
* update bun.lock for eslint dependencies ([e14e63f](https://github.com/A-L-L-A-H/mw-taskos/commit/e14e63f5224cca492d1035a9599fd798f196404b))


### Documentation

* **readme:** list the full agent skill sync matrix ([d97d9df](https://github.com/A-L-L-A-H/mw-taskos/commit/d97d9df6022c717126d556f400789c0e27f7d5bb))
* **readme:** point the release badge at v1.2.0 ([f748ebc](https://github.com/A-L-L-A-H/mw-taskos/commit/f748ebc7b7b8f53008476d831fd6bd56aea239a0))
* **readme:** rewrite README against the v1.1.3 build and refresh screenshots ([56d8942](https://github.com/A-L-L-A-H/mw-taskos/commit/56d894224489fb7a9bbd50c90588f742848eacae))


### Code Refactoring

* **taskos:** split brief rendering and evidence validation ([5aaa865](https://github.com/A-L-L-A-H/mw-taskos/commit/5aaa865f3acbda5a851bd32db6cdb91598d99632))


### Tests

* accept Node 24 module-not-found wording in CLI guard ([8376710](https://github.com/A-L-L-A-H/mw-taskos/commit/8376710f152a17a5935c4ef45f822ce8a6de9b81))
* **ci:** raise vitest timeout budgets for windows runner ([b8aea50](https://github.com/A-L-L-A-H/mw-taskos/commit/b8aea501f32353d001640c0598565755d49d7462))
* validate missing spec anchors and tier routing ([f515f81](https://github.com/A-L-L-A-H/mw-taskos/commit/f515f81c23ef65ec2f286c035796add448fb199b))


### Continuous Integration

* add commitlint and gitleaks security job ([977f383](https://github.com/A-L-L-A-H/mw-taskos/commit/977f3836c1c363569afea3c8c52bfbb4c2dfafd8))
* converge gitleaks scan and unblock Actions startup ([b0d77ab](https://github.com/A-L-L-A-H/mw-taskos/commit/b0d77ab29b3d2ae0d78d3cb8aba87f66d631946b))
* harden release automation and validation ([ef2abe7](https://github.com/A-L-L-A-H/mw-taskos/commit/ef2abe7a0dc49ef34859b74fb17b4a27b70c519f))
* replace disallowed release action ([#7](https://github.com/A-L-L-A-H/mw-taskos/issues/7)) ([5385297](https://github.com/A-L-L-A-H/mw-taskos/commit/538529768d742a26dce41360f733337eac5ce40a))
* restore pinned gitleaks CLI and packages:write permission ([91c41c6](https://github.com/A-L-L-A-H/mw-taskos/commit/91c41c656f0d8fd33692834ae2bdf203461f63f8))
* scope dependabot ecosystems ([#8](https://github.com/A-L-L-A-H/mw-taskos/issues/8)) ([1909224](https://github.com/A-L-L-A-H/mw-taskos/commit/1909224a38fc989e12f30d18b46873efe4ef8a5e))
* update CI workflow from canonical stack template (.github/workflow-templates) ([917de89](https://github.com/A-L-L-A-H/mw-taskos/commit/917de8951d299c80f2edd926ac7ac9f2d9df3b96))


### Miscellaneous Chores

* add CODEOWNERS ([24c6ff7](https://github.com/A-L-L-A-H/mw-taskos/commit/24c6ff7658b04a17796c6d8e7d612781436779b3))
* complete autonomous audit plan (W0, W1, W2) ([9d9b5b3](https://github.com/A-L-L-A-H/mw-taskos/commit/9d9b5b3af76e33225114bf6257f2995fad45bcff))
* **deps:** bump the actions-major group across 1 directory with 3 updates ([#33](https://github.com/A-L-L-A-H/mw-taskos/issues/33)) ([c2b4996](https://github.com/A-L-L-A-H/mw-taskos/commit/c2b4996b50016aa818fdd986c5ceaaec8fe021fa))
* fix maxLineLength violations in scope-gate.ts ([3558e81](https://github.com/A-L-L-A-H/mw-taskos/commit/3558e81fa1410c41f596e877cc63a29b636b63bd))
* fix maxLineLength violations in scope-gate.ts ([638b8f4](https://github.com/A-L-L-A-H/mw-taskos/commit/638b8f420fe8e66daccd8d8d8b4228f507651110))
* fix maxLineLength violations in scope-gate.ts ([b969cf8](https://github.com/A-L-L-A-H/mw-taskos/commit/b969cf832ec8b4432673b89efb74621738deb57c))
* fix maxLineLength violations in scope-gate.ts ([a172827](https://github.com/A-L-L-A-H/mw-taskos/commit/a172827b0043ddb6f8562bbfd60ea4bca65fd101))
* **main:** release 1.1.0 ([#14](https://github.com/A-L-L-A-H/mw-taskos/issues/14)) ([bc3dd36](https://github.com/A-L-L-A-H/mw-taskos/commit/bc3dd36c9800d040518011f178113346ae9a69a6))
* **main:** release 1.1.1 ([#21](https://github.com/A-L-L-A-H/mw-taskos/issues/21)) ([ba96472](https://github.com/A-L-L-A-H/mw-taskos/commit/ba96472b4d7eb0346b42082b19fa347b5c0e2e4d))
* **main:** release 1.1.2 ([#23](https://github.com/A-L-L-A-H/mw-taskos/issues/23)) ([b782cc7](https://github.com/A-L-L-A-H/mw-taskos/commit/b782cc75e72f6e0f0d95a3252aeb509a54a527ac))
* **main:** release 1.1.3 ([#25](https://github.com/A-L-L-A-H/mw-taskos/issues/25)) ([9673169](https://github.com/A-L-L-A-H/mw-taskos/commit/96731694aa26628b193db949274f8d9e8ee52b03))
* **main:** release 1.2.0 ([#30](https://github.com/A-L-L-A-H/mw-taskos/issues/30)) ([a8ee3b8](https://github.com/A-L-L-A-H/mw-taskos/commit/a8ee3b8223ac67fe3a852666d8cba919b84984cc))
* **main:** release 1.2.1 ([#35](https://github.com/A-L-L-A-H/mw-taskos/issues/35)) ([b485aab](https://github.com/A-L-L-A-H/mw-taskos/commit/b485aabda483727b85361668b13ac1900e772bf0))
* **main:** release 1.2.1 ([#48](https://github.com/A-L-L-A-H/mw-taskos/issues/48)) ([99e3efe](https://github.com/A-L-L-A-H/mw-taskos/commit/99e3efe360a46b5c35b0f4141aabf719378ccfd7))
* **plan:** seal autonomous audit plan and T-17 proof ([11aadea](https://github.com/A-L-L-A-H/mw-taskos/commit/11aadeaef023b72a60463077a59e710b584784f2))
* **plan:** serialize overlapping task ownership ([d38f22f](https://github.com/A-L-L-A-H/mw-taskos/commit/d38f22f105ecb7858761144786325234671f746a))
* remove stale package-lock.json in favor of bun.lock ([#2](https://github.com/A-L-L-A-H/mw-taskos/issues/2)) ([a1912d7](https://github.com/A-L-L-A-H/mw-taskos/commit/a1912d77a356b7e2c799d105ff15b66e129e9a3d))
* **sync:** merge main into dev ([58d3d59](https://github.com/A-L-L-A-H/mw-taskos/commit/58d3d592774f3452fac7a780e175eb6ef61d9285))
* **sync:** merge main into dev ([c052a35](https://github.com/A-L-L-A-H/mw-taskos/commit/c052a3569e8053f23119cfad9a18dd7e307a1444))
* **sync:** merge main into dev ([5dbc1c5](https://github.com/A-L-L-A-H/mw-taskos/commit/5dbc1c5acd3db237561da3889048e95ce4cd16ac))
* **sync:** merge main into dev ([ee0a849](https://github.com/A-L-L-A-H/mw-taskos/commit/ee0a8499d5e9430e30e99d048df1bf0954ace19d))
* **sync:** merge main into dev ([892544b](https://github.com/A-L-L-A-H/mw-taskos/commit/892544bcab1e921e4ecf914574a6cda5ceaf5bb8))
* **sync:** merge main into dev ([dde18fc](https://github.com/A-L-L-A-H/mw-taskos/commit/dde18fcfb2cbcaa5d2e9845ae2af6f907fa1a9fb))
* **sync:** merge main into dev ([d9bfa5f](https://github.com/A-L-L-A-H/mw-taskos/commit/d9bfa5f29d50626c8c9c34adfeb4a0abd5224daf))
* **sync:** merge main updates into dev ([0314d95](https://github.com/A-L-L-A-H/mw-taskos/commit/0314d95f4be92d2147fba5fb84c6fbd5a6d50885))
* **t-10:** Readiness DAG sadar lease/dirty ([d328178](https://github.com/A-L-L-A-H/mw-taskos/commit/d32817826abfdede66543b22cf3205f2b36a1acf))
* T-13 ESLint flat config + typescript-eslint for core source files ([ee78edd](https://github.com/A-L-L-A-H/mw-taskos/commit/ee78eddc8a7a67e5c6b995bc6643167ebc08c27c))
* T-13 ignore reconciliation to fix lint on core source files ([2b7ab15](https://github.com/A-L-L-A-H/mw-taskos/commit/2b7ab15ae6f36f83e4d9392ecfc818c46d60c994))
* **t-15:** AGENTS.md ([8d34348](https://github.com/A-L-L-A-H/mw-taskos/commit/8d34348ae265ea605d43511943dd8ce4c5281c4f))
* **t-17:** CSS Activity View + guard stylesheet + konsolidasi test ([81f2f78](https://github.com/A-L-L-A-H/mw-taskos/commit/81f2f7847f9b55f39d9b140093ab1948004dcf14))
* **taskos:** add repo hygiene docs, ignore rules, and lockfile ([fcc7741](https://github.com/A-L-L-A-H/mw-taskos/commit/fcc774183c0f04cc0cda6b79bd60262029ed692a))
* **ui:** sync embedded UI assets ([8a9e332](https://github.com/A-L-L-A-H/mw-taskos/commit/8a9e3322fcd64ecdb013bf2dadd962c967cfc6d1))


### Releases

* promote dev to main ([#11](https://github.com/A-L-L-A-H/mw-taskos/issues/11)) ([1cdcfda](https://github.com/A-L-L-A-H/mw-taskos/commit/1cdcfdab634ec00db07bb70a4e7d6029d5c92a31))
* promote dev to main ([#12](https://github.com/A-L-L-A-H/mw-taskos/issues/12)) ([e8d1cf2](https://github.com/A-L-L-A-H/mw-taskos/commit/e8d1cf255886c6770699abb4fe307617c5e55db4))
* promote dev to main ([#13](https://github.com/A-L-L-A-H/mw-taskos/issues/13)) ([387e3a9](https://github.com/A-L-L-A-H/mw-taskos/commit/387e3a9e8df3786c090a1bf60a9e356c6d0f2585))
* promote dev to main ([#16](https://github.com/A-L-L-A-H/mw-taskos/issues/16)) ([82c8b3d](https://github.com/A-L-L-A-H/mw-taskos/commit/82c8b3de6ff6494ea31d2ac652eaf55a7b85dc28))
* promote dev to main ([#17](https://github.com/A-L-L-A-H/mw-taskos/issues/17)) ([187bd9a](https://github.com/A-L-L-A-H/mw-taskos/commit/187bd9afc4fdee11c4aebf15184cbfb6e9fad052))
* promote dev to main ([#18](https://github.com/A-L-L-A-H/mw-taskos/issues/18)) ([76dc27d](https://github.com/A-L-L-A-H/mw-taskos/commit/76dc27d44de7c05b5c88cd2419d16ddb54bea6c7))
* promote dev to main ([#19](https://github.com/A-L-L-A-H/mw-taskos/issues/19)) ([320ec03](https://github.com/A-L-L-A-H/mw-taskos/commit/320ec0345cb4c8048a187d2624108527078e5195))
* promote dev to main ([#20](https://github.com/A-L-L-A-H/mw-taskos/issues/20)) ([942b827](https://github.com/A-L-L-A-H/mw-taskos/commit/942b8279c26f494c48333acbdb1af80aa81bd84f))
* promote dev to main ([#22](https://github.com/A-L-L-A-H/mw-taskos/issues/22)) ([24e58bc](https://github.com/A-L-L-A-H/mw-taskos/commit/24e58bc6ebd71d729e09402cd143b9ae60948652))
* promote dev to main ([#24](https://github.com/A-L-L-A-H/mw-taskos/issues/24)) ([a5f6d18](https://github.com/A-L-L-A-H/mw-taskos/commit/a5f6d185ab476cdbe4f7e127a6197579b22994b8))
* promote dev to main ([#26](https://github.com/A-L-L-A-H/mw-taskos/issues/26)) ([2d02581](https://github.com/A-L-L-A-H/mw-taskos/commit/2d0258147ceed2bba028ebd17bdba12d00d379cd))
* promote dev to main ([#27](https://github.com/A-L-L-A-H/mw-taskos/issues/27)) ([12debcd](https://github.com/A-L-L-A-H/mw-taskos/commit/12debcde8e61d4e157719ef616c6a9a28e1b1d5d))
* promote dev to main ([#31](https://github.com/A-L-L-A-H/mw-taskos/issues/31)) ([71211b9](https://github.com/A-L-L-A-H/mw-taskos/commit/71211b936d4a2cf24e692eeb610ef26b1b6a0c4c))
* promote dev to main ([#32](https://github.com/A-L-L-A-H/mw-taskos/issues/32)) ([b0411e5](https://github.com/A-L-L-A-H/mw-taskos/commit/b0411e5b6daef99d8d5debc4b9a57fa153ed2c45))
* promote dev to main ([#34](https://github.com/A-L-L-A-H/mw-taskos/issues/34)) ([fcff6fe](https://github.com/A-L-L-A-H/mw-taskos/commit/fcff6fee48c5f6f37c88b33c8adb43af9914b839))
* promote dev to main ([#47](https://github.com/A-L-L-A-H/mw-taskos/issues/47)) ([3e51b65](https://github.com/A-L-L-A-H/mw-taskos/commit/3e51b6532aded110b6cd94e3198bb761d4194967))
* promote dev to main ([#49](https://github.com/A-L-L-A-H/mw-taskos/issues/49)) ([6cbb6da](https://github.com/A-L-L-A-H/mw-taskos/commit/6cbb6da324e65f13f867739ce98943f7425c7eb9))
* promote dev to main ([#9](https://github.com/A-L-L-A-H/mw-taskos/issues/9)) ([9333cb5](https://github.com/A-L-L-A-H/mw-taskos/commit/9333cb5104635a24c59003448a3b83cc4c7ef116))

## [1.2.1](https://github.com/A-L-L-A-H/mw-taskos/compare/v1.2.0...v1.2.1) (2026-12-04)


### Miscellaneous Chores

* **deps:** bump the actions-major group across 1 directory with 3 updates ([#33](https://github.com/A-L-L-A-H/mw-taskos/issues/33)) ([c2b4996](https://github.com/A-L-L-A-H/mw-taskos/commit/c2b4996b50016aa818fdd986c5ceaaec8fe021fa))
* **main:** release 1.2.1 ([#35](https://github.com/A-L-L-A-H/mw-taskos/issues/35)) ([b485aab](https://github.com/A-L-L-A-H/mw-taskos/commit/b485aabda483727b85361668b13ac1900e772bf0))
* remove stale package-lock.json in favor of bun.lock ([#2](https://github.com/A-L-L-A-H/mw-taskos/issues/2)) ([a1912d7](https://github.com/A-L-L-A-H/mw-taskos/commit/a1912d77a356b7e2c799d105ff15b66e129e9a3d))


### Releases

* promote dev to main ([#31](https://github.com/A-L-L-A-H/mw-taskos/issues/31)) ([71211b9](https://github.com/A-L-L-A-H/mw-taskos/commit/71211b936d4a2cf24e692eeb610ef26b1b6a0c4c))
* promote dev to main ([#32](https://github.com/A-L-L-A-H/mw-taskos/issues/32)) ([b0411e5](https://github.com/A-L-L-A-H/mw-taskos/commit/b0411e5b6daef99d8d5debc4b9a57fa153ed2c45))
* promote dev to main ([#34](https://github.com/A-L-L-A-H/mw-taskos/issues/34)) ([fcff6fe](https://github.com/A-L-L-A-H/mw-taskos/commit/fcff6fee48c5f6f37c88b33c8adb43af9914b839))
* promote dev to main ([#47](https://github.com/A-L-L-A-H/mw-taskos/issues/47)) ([3e51b65](https://github.com/A-L-L-A-H/mw-taskos/commit/3e51b6532aded110b6cd94e3198bb761d4194967))

## [1.2.1](https://github.com/A-L-L-A-H/mw-taskos/compare/v1.2.0...v1.2.1) (2026-12-03)


### Releases

* promote dev to main ([#31](https://github.com/A-L-L-A-H/mw-taskos/issues/31)) ([71211b9](https://github.com/A-L-L-A-H/mw-taskos/commit/71211b936d4a2cf24e692eeb610ef26b1b6a0c4c))
* promote dev to main ([#32](https://github.com/A-L-L-A-H/mw-taskos/issues/32)) ([b0411e5](https://github.com/A-L-L-A-H/mw-taskos/commit/b0411e5b6daef99d8d5debc4b9a57fa153ed2c45))
* promote dev to main ([#34](https://github.com/A-L-L-A-H/mw-taskos/issues/34)) ([fcff6fe](https://github.com/A-L-L-A-H/mw-taskos/commit/fcff6fee48c5f6f37c88b33c8adb43af9914b839))

## [1.2.0](https://github.com/A-L-L-A-H/mw-taskos/compare/v1.1.3...v1.2.0) (2026-12-02)


### Features

* release federated TaskOS, GitHub poller, bukugambarlangit/worker & chalkboard UI ([#28](https://github.com/A-L-L-A-H/mw-taskos/issues/28)) ([fc43462](https://github.com/A-L-L-A-H/mw-taskos/commit/fc434629bffa4ecd4bcce55591b0d8a0ad4a8d9b))


### Bug Fixes

* **ci:** target current main SHA and main CI checks in release workflow ([8c2cf46](https://github.com/A-L-L-A-H/mw-taskos/commit/8c2cf462c55a6a2003d7f79d7fa33eef2b54a014))


### Releases

* promote dev to main ([#27](https://github.com/A-L-L-A-H/mw-taskos/issues/27)) ([12debcd](https://github.com/A-L-L-A-H/mw-taskos/commit/12debcde8e61d4e157719ef616c6a9a28e1b1d5d))

## [1.1.3](https://github.com/A-L-L-A-H/mw-taskos/compare/v1.1.2...v1.1.3) (2026-12-02)


### Releases

* promote dev to main ([#24](https://github.com/A-L-L-A-H/mw-taskos/issues/24)) ([a5f6d18](https://github.com/A-L-L-A-H/mw-taskos/commit/a5f6d185ab476cdbe4f7e127a6197579b22994b8))
* promote dev to main ([#26](https://github.com/A-L-L-A-H/mw-taskos/issues/26)) ([2d02581](https://github.com/A-L-L-A-H/mw-taskos/commit/2d0258147ceed2bba028ebd17bdba12d00d379cd))

## [1.1.2](https://github.com/A-L-L-A-H/mw-taskos/compare/v1.1.1...v1.1.2) (2026-12-01)


### Releases

* promote dev to main ([#22](https://github.com/A-L-L-A-H/mw-taskos/issues/22)) ([24e58bc](https://github.com/A-L-L-A-H/mw-taskos/commit/24e58bc6ebd71d729e09402cd143b9ae60948652))

## [1.1.1](https://github.com/A-L-L-A-H/mw-taskos/compare/v1.1.0...v1.1.1) (2026-12-01)


### Releases

* promote dev to main ([#18](https://github.com/A-L-L-A-H/mw-taskos/issues/18)) ([76dc27d](https://github.com/A-L-L-A-H/mw-taskos/commit/76dc27d44de7c05b5c88cd2419d16ddb54bea6c7))
* promote dev to main ([#19](https://github.com/A-L-L-A-H/mw-taskos/issues/19)) ([320ec03](https://github.com/A-L-L-A-H/mw-taskos/commit/320ec0345cb4c8048a187d2624108527078e5195))
* promote dev to main ([#20](https://github.com/A-L-L-A-H/mw-taskos/issues/20)) ([942b827](https://github.com/A-L-L-A-H/mw-taskos/commit/942b8279c26f494c48333acbdb1af80aa81bd84f))

## [1.1.0](https://github.com/A-L-L-A-H/mw-taskos/compare/v1.0.0...v1.1.0) (2026-12-01)


### Features

* **brain:** implement SQLite/D1/Turso storage adapter abstraction and deterministic build tests ([de2fa08](https://github.com/A-L-L-A-H/mw-taskos/commit/de2fa0886ce4a19b4bbdd61d016a7aa5a11c9bbe))
* initial commit of @moonwitness/plan-taskos Cognitive WorkGraph OS SDK ([96feaa4](https://github.com/A-L-L-A-H/mw-taskos/commit/96feaa4fd793dd24237bc39fa8bfac41f355a9ce))
* **validator:** enforce V30 realistic verify command policy ([8c3d548](https://github.com/A-L-L-A-H/mw-taskos/commit/8c3d548d6e8a685f76a3305e178753616aa81f5b))
* vendor-neutral Cognitive WorkGraph OS SDK ([5905701](https://github.com/A-L-L-A-H/mw-taskos/commit/5905701ea5a54c9b489b8d9e5abc16a5353896a8))


### Bug Fixes

* **ci:** restore gitleaks CLI, self-contained tsconfig, and dev triggers ([765d253](https://github.com/A-L-L-A-H/mw-taskos/commit/765d25312f2564e7b8eaba4eadda6c9450866469))
* **plan-taskos:** port root CLI build guard from mw-xv ([c365bba](https://github.com/A-L-L-A-H/mw-taskos/commit/c365bba8162bc6c0b2d96e78231c82b2800928ac))
* **taskos:** harden evidence validation and proof checks ([6a4ce96](https://github.com/A-L-L-A-H/mw-taskos/commit/6a4ce96dd4477696de44883f84bdd4b296d1dbfd))


### Code Refactoring

* **taskos:** split brief rendering and evidence validation ([5aaa865](https://github.com/A-L-L-A-H/mw-taskos/commit/5aaa865f3acbda5a851bd32db6cdb91598d99632))


### Tests

* accept Node 24 module-not-found wording in CLI guard ([8376710](https://github.com/A-L-L-A-H/mw-taskos/commit/8376710f152a17a5935c4ef45f822ce8a6de9b81))
* validate missing spec anchors and tier routing ([f515f81](https://github.com/A-L-L-A-H/mw-taskos/commit/f515f81c23ef65ec2f286c035796add448fb199b))


### Continuous Integration

* add commitlint and gitleaks security job ([977f383](https://github.com/A-L-L-A-H/mw-taskos/commit/977f3836c1c363569afea3c8c52bfbb4c2dfafd8))
* converge gitleaks scan and unblock Actions startup ([b0d77ab](https://github.com/A-L-L-A-H/mw-taskos/commit/b0d77ab29b3d2ae0d78d3cb8aba87f66d631946b))
* replace disallowed release action ([#7](https://github.com/A-L-L-A-H/mw-taskos/issues/7)) ([5385297](https://github.com/A-L-L-A-H/mw-taskos/commit/538529768d742a26dce41360f733337eac5ce40a))
* restore pinned gitleaks CLI and packages:write permission ([91c41c6](https://github.com/A-L-L-A-H/mw-taskos/commit/91c41c656f0d8fd33692834ae2bdf203461f63f8))
* scope dependabot ecosystems ([#8](https://github.com/A-L-L-A-H/mw-taskos/issues/8)) ([1909224](https://github.com/A-L-L-A-H/mw-taskos/commit/1909224a38fc989e12f30d18b46873efe4ef8a5e))
* update CI workflow from canonical stack template (.github/workflow-templates) ([917de89](https://github.com/A-L-L-A-H/mw-taskos/commit/917de8951d299c80f2edd926ac7ac9f2d9df3b96))


### Miscellaneous Chores

* add CODEOWNERS ([24c6ff7](https://github.com/A-L-L-A-H/mw-taskos/commit/24c6ff7658b04a17796c6d8e7d612781436779b3))
* fix maxLineLength violations in scope-gate.ts ([3558e81](https://github.com/A-L-L-A-H/mw-taskos/commit/3558e81fa1410c41f596e877cc63a29b636b63bd))
* fix maxLineLength violations in scope-gate.ts ([638b8f4](https://github.com/A-L-L-A-H/mw-taskos/commit/638b8f420fe8e66daccd8d8d8b4228f507651110))
* fix maxLineLength violations in scope-gate.ts ([b969cf8](https://github.com/A-L-L-A-H/mw-taskos/commit/b969cf832ec8b4432673b89efb74621738deb57c))
* fix maxLineLength violations in scope-gate.ts ([a172827](https://github.com/A-L-L-A-H/mw-taskos/commit/a172827b0043ddb6f8562bbfd60ea4bca65fd101))
* **taskos:** add repo hygiene docs, ignore rules, and lockfile ([fcc7741](https://github.com/A-L-L-A-H/mw-taskos/commit/fcc774183c0f04cc0cda6b79bd60262029ed692a))


### Releases

* promote dev to main ([#11](https://github.com/A-L-L-A-H/mw-taskos/issues/11)) ([1cdcfda](https://github.com/A-L-L-A-H/mw-taskos/commit/1cdcfdab634ec00db07bb70a4e7d6029d5c92a31))
* promote dev to main ([#12](https://github.com/A-L-L-A-H/mw-taskos/issues/12)) ([e8d1cf2](https://github.com/A-L-L-A-H/mw-taskos/commit/e8d1cf255886c6770699abb4fe307617c5e55db4))
* promote dev to main ([#13](https://github.com/A-L-L-A-H/mw-taskos/issues/13)) ([387e3a9](https://github.com/A-L-L-A-H/mw-taskos/commit/387e3a9e8df3786c090a1bf60a9e356c6d0f2585))
* promote dev to main ([#16](https://github.com/A-L-L-A-H/mw-taskos/issues/16)) ([82c8b3d](https://github.com/A-L-L-A-H/mw-taskos/commit/82c8b3de6ff6494ea31d2ac652eaf55a7b85dc28))
* promote dev to main ([#17](https://github.com/A-L-L-A-H/mw-taskos/issues/17)) ([187bd9a](https://github.com/A-L-L-A-H/mw-taskos/commit/187bd9afc4fdee11c4aebf15184cbfb6e9fad052))
* promote dev to main ([#9](https://github.com/A-L-L-A-H/mw-taskos/issues/9)) ([9333cb5](https://github.com/A-L-L-A-H/mw-taskos/commit/9333cb5104635a24c59003448a3b83cc4c7ef116))

## [1.0.0] — 2026-12-02

### Added
- **Brand & Narrative Transformation ("Buku Gambar 24 Crayon")**: Complete bilingual Gen-Z kindergarten sketchbook storytelling across the Observatory UI, interactive 3-step `CrayonTour` onboarding, CLI `--help` / `setup` / `doctor` / `preflight` / `autopilot` text output, and README docs.
- **Official `@moonwitness/assets/illustrations/crayon-pack` Integration**:
  - 4 Riot Stage backdrops: `KELAS TK` (`classroom`), `BUKU GAMBAR` (`sketchbook`), `TAMAN BERMAIN` (`playground`), and `PAMERAN RIOT` (`exhibition`).
  - 4 chibi anime portraits rendered inside Riot HUD / stage dialogue cards (`bu-guru`, `kid-red`, `kid-cyan`, `kid-yellow`).
  - Boss sprite (`boss-kertas-raksasa.webp`), sealed wave stamps (`stamp-bintang-100.webp`), empty sketchbook illustration (`state-empty-sketchbook.webp`), and theme-reactive brand lockups (`crayon-lockup-dark.webp` / `crayon-lockup-light.webp`).
- **Windows Double-Click Quick-Launcher & Setup Auto-Open**: Running the compiled binary interactively with zero flags launches the daemonized Observatory and opens `http://127.0.0.1:4550/?tab=riot`; `plan-taskos setup` opens Pameran Riot automatically unless `--no-open` or `--no-start` is set.
- **Cross-Platform Binary Release Pipeline**: Added `build:bin:win`, `build:bin:linux`, `build:bin:mac-arm64`, `build:bin:mac-x64`, `build:bin:all`, `scripts/build/checksums.mjs` (`SHA256SUMS.txt`), and GitHub Release binary artifact uploads in `.github/workflows/release.yml`.

### Fixed
- Added `.webp`, `.jpg`, and `.jpeg` MIME mappings in `scripts/build/sync-ui.mjs` so compiled standalone binaries serve embedded WebP illustrations with `image/webp`.
