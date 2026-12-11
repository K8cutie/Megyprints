# Megyprints 2.2.9 · Android build 129

This branch contains the incremental source update for maintainers with the Megyprints 2.2.8 Android and shop source. The Android app gains a moving first-album guide, resumes interrupted PDF and video uploads, and shows the shop’s file receipt during checkout. The shop changes support resumable uploads and the order receipt.

## Apply the Android update

1. Start with a copy of the 2.2.8 Android source. From its project root, run `git apply --check /path/to/android-2.2.9.patch` and then `git apply /path/to/android-2.2.9.patch`, using the path to this branch’s patch file.
2. Copy this branch’s `mobile/` directory into the Android project’s `mobile/` directory, preserving the directory structure. It contains the new source files, tests and animation assets.
3. Use the project’s existing Android build process and deployment configuration. The patch sets version 2.2.9 and version code 129.

## Apply the shop update

Copy this branch’s `api/` and `supabase/migrations/` directories into the corresponding directories of the 2.2.8 shop project. Apply the included migration through the shop’s normal migration process before deploying the updated endpoints. Supply payment and storage configuration through the shop’s private deployment process.

## Verification

Replaying the Android update on the release baseline reproduced all 1,197 files in the build 129 source snapshot. Replaying the shop update reproduced all 726 files in the shop snapshot. The release checks covered 1,842 Android tests, 3,350 shared tests and 3,068 shop tests.
