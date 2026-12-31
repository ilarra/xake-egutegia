# xake.app Android TWA Wrapper

Trusted Web Activity (TWA) wrapper for `https://xake.app`, generated with `@bubblewrap/cli@1.28.1` (`packageId`: `app.xake.twa`, `minSdkVersion`: `24`, `compileSdkVersion`/`targetSdkVersion`: `36`, notification delegation enabled, location delegation disabled).

## Keystore & Credentials (outside git)

- **Upload keystore:** `/home/ilarra/.config/xake-twa/upload.keystore` (PKCS12, alias `xake-upload`)
- **Passwords env file:** `/home/ilarra/.config/xake-twa/keystore.env` (`chmod 600`)
- **Bubblewrap config:** `/home/ilarra/.bubblewrap/config.json`

Back up `upload.keystore` and `keystore.env` securely off-machine (never commit them to git).

## Building a Release (`.aab` and `.apk`)

`bubblewrap build` expects `tools/` or `bin/` directly under `ANDROID_HOME` and hardcoded `build-tools;36.1.0`, so this directory uses `./build-release.sh`, which runs `./gradlew assembleRelease bundleRelease` and signs with the latest installed SDK `build-tools` (`zipalign`, `apksigner`) and JDK 17 `jarsigner`:

```bash
cd /home/ilarra/Projects/xake-egutegia/twa
./build-release.sh
```

Outputs (gitignored):
- `app-release-bundle.aab` — upload to Google Play Console
- `app-release-signed.apk` — sideload onto a device for testing

## Bumping Versions

1. Increment `appVersionCode` and update `appVersionName` (and `appVersion`) in `twa-manifest.json`.
2. Regenerate the Android project files:
   ```bash
   npx -y @bubblewrap/cli@1.28.1 update --skipVersionUpgrade
   ```
3. Run `./build-release.sh`.

## Digital Asset Links & Play App Signing

The single source of truth for Digital Asset Links is `../public/.well-known/assetlinks.json` (served at `https://xake.app/.well-known/assetlinks.json` with `max-age=0, must-revalidate`).

After enrolling in **Google Play App Signing**:
1. Open Google Play Console → **Release → Setup → App integrity → App signing key certificate**.
2. Copy the **SHA-256 certificate fingerprint** (uppercase colon-separated hex).
3. Append it to `sha256_cert_fingerprints` in `../public/.well-known/assetlinks.json` (keeping the upload key fingerprint so sideloaded builds also verify without a browser bar) and deploy `xake.app`.
