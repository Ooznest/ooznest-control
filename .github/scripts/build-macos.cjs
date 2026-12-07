const { build, Platform, Arch } = require('electron-builder');

for (const name of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID']) {
    if (!process.env[name]?.trim()) {
        throw new Error(`Missing GitHub Actions secret: ${name}`);
    }
}

build({
    targets: Platform.MAC.createTarget(['dmg', 'zip'], Arch.x64, Arch.arm64),
    publish: 'never',
    config: {
        forceCodeSigning: true,
        mac: {
            hardenedRuntime: true,
            notarize: { teamId: process.env.APPLE_TEAM_ID },
        },
    },
}).catch(error => {
    console.error(error);
    process.exitCode = 1;
});
