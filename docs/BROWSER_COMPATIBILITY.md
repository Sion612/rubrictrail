# Browser compatibility checklist

Use the [public demo](https://sion612.github.io/rubrictrail/) with only the
fictional LumaLane material in [samples](../samples/). These observations cover
one desktop workflow on specific builds. They do not establish general browser
support.

## Approximately five minutes per browser

1. Start with a new private window or ephemeral browser context. Open the
   network panel before navigation and keep its log across reloads. Check
   [the deployed revision](https://sion612.github.io/rubrictrail/deployment.txt)
   separately before and after the run. Start on **My assignments** with no
   assignments.
2. Choose **New assignment** → **Try the fictional sample** and load the
   sample. Visit **Brief**, **Rubric**, **Plan**, **Check** and **Progress**.
3. Choose **All assignments** → **New assignment** → **Upload assignment
   files**. Select only [the brief](../samples/lumalane-assignment-brief.txt)
   and [the rubric](../samples/lumalane-rubric.txt) together. Compare the
   suggested title, deadline, word count, citation style and five criteria
   with the files. If prompted to repair the rubric, use only its published
   names and weights. Record any corrections.
4. Choose **Create local project**. In **Plan**, complete the first available
   task. Reload, reopen **OM302 Operations Management** and check that the
   same task is still checked.
5. Use **Project backup options** → **Download backup**. After the notification
   disappears, choose **Manage local workspace** → **Review project deletion**.
   Confirm the title and delete only the uploaded project. Check that the
   built-in sample remains. From **New assignment**, choose **Restore assignment
   backup as new**, select the downloaded backup and verify the completed task
   in **Plan**.
6. Review page requests across the entire flow. Check for Live API paths
   (`/api/live/*`), `api.openai.com` and any unrelated origin.
7. Delete the downloaded backup and clear site data in the isolated context.
   Reload and confirm there are no assignments. Close the temporary context
   to discard the remaining cache. Record only the revision, environment,
   per-step outcomes and narrow observations. Report failures with fictional
   steps, without uploading backups, storage data or network logs.

## Public demo · 26 December 2026

The deployment marker matched [`c0cbdd6`](https://github.com/Sion612/rubrictrail/commit/c0cbdd6eda2ad96900ee384520ecb1e04def00ba)
before and after both checks. [Main CI](https://github.com/Sion612/rubrictrail/actions/runs/51880353452)
and [Pages deployment](https://github.com/Sion612/rubrictrail/actions/runs/51881118034)
also passed for that revision.

Both runs used one-off, headless automation on Windows 11 25H2 (x64).
They were separate from the Chromium CI suite. No manual browser session or
Safari test was performed.

- **Firefox** used Mozilla's release build 162.0.2 with private browsing
  enabled in a fresh profile. geckodriver 0.37.1 drove the browser and
  WebDriver BiDi observed requests.
- **WebKit** used Playwright 1.66.0 with WebKit 27.2 (build 2405) in a new
  non-persistent context. Playwright observed requests.

| Step | Firefox 162.0.2 | Playwright WebKit 27.2 | Observation |
| --- | --- | --- | --- |
| 1. Start | Pass | Pass | The dashboard showed no assignments. The app created an empty workspace index and reserve on startup. |
| 2. Sample | Pass | Pass | The LumaLane project opened and all five views rendered. |
| 3. TXT import | Pass | Pass | Both files produced the title OM302 Operations Management, 7 September 2026, 2,000 words and Harvard referencing. The five weights were 20%, 25%, 20%, 25% and 10% in source order. No rubric repairs were needed. |
| 4. Persistence | Pass | Pass | The first task retained its title and checked state after reload and reopen. |
| 5. Recovery | Pass | Pass | Deleting the imported project left one active assignment. Restoring the backup as new brought the count back to two and preserved the completed task. |
| 6. Network | Pass | Pass | Firefox recorded 42 distinct page HTTP(S) URLs and WebKit 41. All stayed under `https://sion612.github.io/rubrictrail/`. No Live API or third-party request was observed. |
| 7. Cleanup | Pass | Pass | The backup was deleted. Clearing cookies and web storage followed by a reload left zero assignments. The temporary contexts were closed. |

In an initial Firefox run the download confirmation briefly covered **Review
project deletion**. Waiting for the notification to disappear allowed the
click to reach the button.

## Draft check follow-up · 25 December 2026

On the local static v0.9.0 candidate under `/rubrictrail/`, Playwright
Chromium 149.0.7827.55, Playwright Firefox 151.0 and Playwright WebKit 26.5
each displayed all four items after a Chinese paste, a Chinese TXT import
and an English DOCX import. Each example contained two weighted rows followed
by two explicit unweighted directions. The paste and DOCX paths used 1366×920,
the TXT path 390×844. All nine checks reached four checked items without
horizontal overflow. Chromium and Firefox also exported all four items.
WebKit export was not checked. These were automated checks with fictional
material on Windows. The public checks use the separate revisions recorded here.

## Public demo · 30 August 2026

- Date: 30 August 2026
- Public demo: <https://sion612.github.io/rubrictrail/>
- Deployed revision: [`0d9255bfe7724d1de72a8027ea3b1c9582a33962`](https://github.com/Sion612/rubrictrail/commit/0d9255bfe7724d1de72a8027ea3b1c9582a33962)
- OS family/version: Windows 11, 64-bit
- Firefox: Mozilla Firefox 154.0.1, the vendor Firefox release, in private mode
  with a new temporary profile; driven through geckodriver 0.37.1 and WebDriver
  BiDi
- WebKit: Playwright WebKit 26.5, build 2311, through Playwright 1.61.1 in a new
  ephemeral browser context

Playwright WebKit is not Safari. No Safari, macOS, iOS, mobile user agent, touch
device or normal browser profile was used. The Firefox and WebKit checks were a
one-off operator-driven scripted run; they are separate from the repository's
automated desktop and responsive Chromium projects.

### Results

| Step | Firefox 154.0.1 | Playwright WebKit 26.5 | Narrow observation |
| --- | --- | --- | --- |
| 1. Private/ephemeral start | Pass | Pass | Firefox used `-private` with a new temporary profile. WebKit used a new non-persistent Playwright context. Initial RubricTrail site storage was empty in both. |
| 2. Sample and five views | Pass | Pass | The LumaLane sample rendered in Brief, Rubric, Plan, Check and Progress. |
| 3. Repository TXT files | Pass | Pass | Only the two named `samples/` files were uploaded. The parser asked for rubric confirmation in both browsers, so the five exact fictional criterion names and published weights were entered from `lumalane-rubric.txt`; the total displayed as 100%. |
| 4. Create, complete, reload | Pass | Pass | The project was created, the first Action Plan item was completed, and the checked state remained after reload and reopen. |
| 5. Backup, reset, restore | Pass | Pass | A one-project backup was downloaded, the project was deleted through Storage & recovery, the backup was restored as new, and the completed item remained complete. |
| 6. Network boundary | Pass | Pass | Firefox WebDriver BiDi observed 40 distinct page-context HTTP(S) URLs; Playwright observed 39. Every URL stayed under `https://sion612.github.io/rubrictrail/`. Neither run saw a Live API path, `api.openai.com`, an unrelated origin, a failed request, a console error or a page error. |
| 7. Cleanup | Pass | Pass | The downloaded fictional backups were deleted. Cookies, cache, local storage and session storage were cleared; reload showed an empty workspace before each temporary context closed. |

The temporary screenshots used to check that the restored Plan view was
rendered and free of a framework error overlay were deleted after inspection.
No screenshot archive, backup, browser profile, local-storage payload, console
dump, private input or identifying machine detail is committed.

## Evidence boundary

This pass does not certify complete browser support, accessibility conformance,
performance, security or every RubricTrail state. It does not add Firefox or
WebKit to CI and does not replace the existing automated Chromium regression
suite. Browser storage capacity and private-mode policy can also vary by browser
and deployment. Repeat the checklist after a material browser, persistence or
public-demo change, and record failures with fictional reproduction data only.
