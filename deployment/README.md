# Container browser sandbox

`chromium-seccomp.json` is the unmodified profile from Microsoft Playwright v1.64.1:

https://raw.githubusercontent.com/microsoft/playwright/v1.64.1/utils/docker/seccomp_profile.json

SHA-256: `cc3e61cabda6bbc1e53e54d27ba4d55a9d3be829b6dd1a596f4a7b31b1cc7849`.

Playwright's [Docker guidance](https://playwright.dev/python/docs/docker#crawling-and-scraping) recommends a non-root user and the default seccomp profile extended to allow user namespace creation for Chromium's sandbox. Compose and `verify-docker` use this profile. The application does not disable the Chromium sandbox or require privileged containers. The host kernel must support unprivileged user namespaces.

The Docker image installs locked dependencies and browser runtime in separate cached stages so application-only changes do not reinstall Chromium. Acceptance uses synthetic data in a temporary named volume, then removes only its own container, image tag and volume.
