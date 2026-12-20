# Test signing key

`wirdi-test.keystore` signs the **test builds only** (application id ending in `.test`).
Its password is public on purpose (`android`), so that every test build carries the same signature
and installs over the previous one.

It must never sign a build that goes to a store or to the public download page.
The release key is not in this repository.
