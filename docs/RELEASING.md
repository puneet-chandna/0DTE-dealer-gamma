# Releasing the Installable App

Pushing a version tag builds every download on GitHub's own runners and leaves them as a **draft** release. Nothing reaches anyone until you publish the draft.

## Make a release

1. Set the same version in `backend/app/version.py` and `desktop/package.json`, then merge.
2. Tag it and push the tag: `git tag v0.9.0 && git push origin v0.9.0`.
3. When the `release` workflow finishes, open the draft release, try a download, and publish it as the latest release.

Pull requests that change the desktop app build everything too, without making a release. You can also run the workflow by hand from the Actions tab.

After changing `backend/requirements-app.txt`, refresh the tested library versions that installs use:

```bash
cd backend
uv pip compile --universal --no-annotate --python-version 3.12 requirements-app.txt -o constraints.txt
```

## Updates through apt

apt only accepts signed sources, so this needs a signing key once. Without it, the `.deb` still installs but does not update through apt.

```bash
gpg --quick-generate-key "0DTE Research releases" ed25519 sign never
gpg --armor --export-secret-keys "0DTE Research releases" | gh secret set APT_SIGNING_KEY
```

Leave the passphrase empty, because the workflow cannot type one. Keep a private backup of the key: if it is lost, everyone has to install again to get updates.

## Signed Mac app

This needs a paid Apple Developer account. Set these repository secrets, and the Mac app is signed, notarized and updates itself:

| Secret | What it is |
| --- | --- |
| `MAC_CERTIFICATE` | Developer ID Application certificate (`.p12`), base64 encoded |
| `MAC_CERTIFICATE_PASSWORD` | Password of that file |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | The account that notarizes it |

Without them the Mac app still builds. Installing it with the command in the README works; opening the `.dmg` from a browser needs **System Settings → Privacy & Security → Open Anyway**.

## Build it on your own computer

```bash
(cd frontend && pnpm install --frozen-lockfile && pnpm build:app)
cd desktop && npm ci
uv venv --python 3.12 build/venv
VIRTUAL_ENV=$PWD/build/venv uv pip install -r ../backend/requirements-app.txt -c ../backend/constraints.txt pyinstaller==6.16.0
build/venv/bin/pyinstaller --noconfirm --distpath build --workpath build/work server.spec
npm start          # run it
npm run pack       # or package it into desktop/dist
```
