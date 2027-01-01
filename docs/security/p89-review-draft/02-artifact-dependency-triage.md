# P89 artifact and dependency triage

**Status:** Evidence triage, not security approval  
**Repository snapshot:** main e11a80de1b4c418148c75570b76ac30175bdb20d  
**Artifact:** GitHub Actions artifact 18311992109, p89-saml-node-saml-5.3.0-review

## 1. Exact artifact verification

The repository issue and artifact listing identify:

- Workflow run: 52921657209
- Artifact ID: 18311992109
- Artifact name: p89-saml-node-saml-5.3.0-review
- GitHub artifact digest: sha256:173efb8f03d4dfa115f1749681367ee9749e53d2ac8bba558316482b9b3cbe36
- Candidate source marker inside the artifact: Node-SAML tag v5.3.0, commit 5157a14e85df395e8a6fc906fab70668f9f31bd0

The artifact was downloaded from the GitHub Actions artifact endpoint into the review working directory as p89-saml-node-saml-5.3.0-review.zip. The following command was run against the downloaded bytes:

    sha256sum p89-saml-node-saml-5.3.0-review.zip

Observed output:

    173efb8f03d4dfa115f1749681367ee9749e53d2ac8bba558316482b9b3cbe36  p89-saml-node-saml-5.3.0-review.zip

**Result: MATCH.** The locally calculated digest matches the GitHub artifact digest recorded in Issue #109 and the artifact listing. This verifies the downloaded ZIP bytes against the recorded artifact digest. It does not independently prove the provenance of every file inside the artifact, the source commit's authenticity, or that the artifact represents a P88-approved candidate.

Reproduction with GitHub CLI (requires authorized access):

    gh api -H "Accept: application/vnd.github+json" /repos/yourgeekbro/Helixis-AI/actions/artifacts/18311992109/zip > p89-saml-node-saml-5.3.0-review.zip
    sha256sum p89-saml-node-saml-5.3.0-review.zip
    unzip -l p89-saml-node-saml-5.3.0-review.zip

The archive listing includes candidate-source.txt, candidate-security-probes.json, samlify-security-probes.json, npm-audit-full.json, npm-audit-production.json, samlify-yarn-audit-full.json, samlify-npm-audit/package-lock.json, production dependency inventories, and upstream test/build logs.

## 2. Workflow completion is not security approval

The PR #108 evidence record reports successful completion of workflow 52921657209 and its review steps. That is evidence that the configured workflow ran and produced the artifact. It is not evidence that either candidate passed P88. The Node-SAML probes deliberately reproduced weak-algorithm acceptance, destination/recipient mismatch acceptance, DOCTYPE/malformed-XML parser behavior, and the non-atomic replay race. A green workflow can therefore mean the expected negative behavior was reproduced.

Current disposition remains:
- @node-saml/node-saml 5.3.0 — NO-GO.
- samlify 2.15.1 — NOT APPROVED.

## 3. Node-SAML 5.3.0 artifact audit

The artifact's npm-audit-full.json reports 9 vulnerability findings across a 617-entry dependency graph: 18 production, 600 development, and 2 optional dependency entries. The separate production audit reports zero findings across the 18 production dependency entries.

| Package | Advisory severity | Directness in candidate package | Graph location / impact boundary | Production reachable? |
|---|---:|---|---|---|
| diff | Low | Transitive | Via Mocha test tooling | No in the artifact's production-only audit |
| glob | Moderate | Transitive | Root and nested copies under test tooling; multiple advisory paths | No in the artifact's production-only audit |
| js-yaml | High | Transitive | Nested under @istanbuljs/load-nyc-config and root dev tooling | No in the artifact's production-only audit |
| minimatch | Moderate | Transitive | Nested under ESLint, TypeScript ESLint, glob and Mocha paths | No in the artifact's production-only audit |
| mocha | Moderate | Direct dev dependency | Candidate test runner; remediation reported as a major-version update | No in production; reachable when candidate tests run |
| nyc | Moderate | Direct dev dependency | Candidate coverage tooling | No in production; reachable when candidate tests run |
| rimraf | Moderate | Transitive | Development/test filesystem tooling | No in the artifact's production-only audit |
| serialize-javascript | High | Transitive | Reached through Mocha-related development graph | No in the artifact's production-only audit |
| test-exclude | Moderate | Transitive | Coverage/test tooling via glob/minimatch | No in the artifact's production-only audit |

The audit identifies no direct production dependency with an advisory in this report. “Not production reachable” is limited to the separate production-only dependency graph that was audited; it does not mean the package is harmless when its development/test tools are executed. The complete transitive development graph still requires remediation and license review before adopting the candidate.

## 4. samlify 2.15.1 full-lockfile audit

The artifact's samlify-yarn-audit-full.json contains an auditSummary of 343 dependency entries, 2 critical, 3 high and 15 moderate advisory occurrences. It contains 20 auditAdvisory records; repeated dependency paths account for multiple records. The records reduce to the following distinct vulnerable package/advisory groups:

| Package/version in full inventory | Severity / advisory | Directness | Observed dependency path | Production reachability assessment |
|---|---|---|---|---|
| cross-spawn 7.0.6 | Critical GHSA-ghv9-86vm-4v8m; High GHSA-m6qr-m48x-3xhh; High GHSA-w3gc-668g-rf8f | Transitive | eslint → cross-spawn | Not present in the isolated production-only lock/inventory; development tooling remains affected |
| vite 6.4.4 | Critical GHSA-p4f5-76q4-ffq7; Moderate GHSA-8g5g-mxqh-grgj | Transitive | vitepress → vite | Not present in isolated production-only graph; development/docs server exposure remains a risk if run network-exposed |
| js-yaml 4.3.2 | High GHSA-2xrw-5p2q-h55j | Transitive | eslint → @eslint/eslintrc → js-yaml | Not present in isolated production-only graph |
| minimatch 10.2.6 | Moderate GHSA-g3hv-75wg-m249; Moderate GHSA-c859-jr93-m5j4 | Transitive | typescript-eslint → typescript-estree / utils → minimatch | Not present in isolated production-only graph |
| semver 7.7.4 (and 7.8.5 also appears in full inventory) | Moderate GHSA-rfgr-cjwv-66j6 | Transitive | typescript-eslint → typescript-estree → semver | Vulnerable 7.7.4 path; not present in isolated production-only graph |

The auditSummary severity counts are occurrence counts, not five or nine independent runtime packages. The five package families above account for the unique package groups shown in the audit records. No flagged package is a direct samlify runtime dependency in the supplied audit paths.

The artifact also contains an isolated production-only npm audit for samlify 2.15.1. Its production inventory has 12 lock entries and reports zero vulnerabilities. This does not erase the full-lockfile findings: the full lock includes development, lint, documentation, and test tooling. In particular, a network-exposed VitePress/Vite development server and command-spawning build tools have their own operational attack surfaces.

The full audit metadata's dev classification is not sufficiently reliable to call every entry non-reachable solely from its dev flag. The package paths and the separate 12-entry production inventory support the narrower statement: the flagged package families are not in that isolated production-only runtime graph, but are present in the full development/documentation graph.

## 5. Current Helixis repository dependency boundary

At main e11a80de1b4c418148c75570b76ac30175bdb20d:

- Root package.json has no @node-saml/node-saml or samlify dependency.
- Root package-lock.json has no package entries matching node-saml or samlify; it contains 386 package records.
- No root yarn.lock was found.
- services/saml-java/pom.xml declares Spring Boot 4.0.1, Spring Security 7.2.1, OpenSAML 5.3.0, Java 21. The Maven effective POM, complete resolved dependency tree, dependency-check/SCA report, and exact Maven artifact digests are NOT IN REPO / UNVERIFIED in this snapshot.

Do not confuse the candidate audit artifacts with the current Helixis root dependency graph. Do not install either rejected Node candidate.

## 6. Required follow-up

1. Retain the verified ZIP and digest in the immutable P89 evidence package.
2. Have the external reviewer fetch the exact upstream Node-SAML tag/commit and verify source provenance independently.
3. Re-run current advisories against the exact Maven graph for Spring Boot 4.0.1 / Spring Security 7.2.1 / OpenSAML 5.3.0, including the OpenSAML BOM override. Save machine-readable report and SHA-256.
4. For any future library candidate, produce both full-graph and production-only audits, package inventories, license inventory, and dependency path evidence.
5. Remediate or formally document all reachable findings. Any risk acceptance requires executive and security sign-off; no waiver can override P88 mandatory controls.
