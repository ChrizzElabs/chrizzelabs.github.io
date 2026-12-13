const { Plugin } = require("@opencode/plugin/gui");
const { BrowserWindow } = require("electron");
const fs = require("node:fs");

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(get, name) {
  const end = Date.now() + 12000;
  while (Date.now() < end) {
    const result = await get();
    if (result) return result;
    await delay(150);
  }
  throw new Error(`Missing ${name}`);
}

async function check(ctx) {
  const expected = process.env.COMPAT_EXPECTED_VERSION;
  if (!ctx.app.packaged || ctx.app.version !== expected)
    throw new Error(`Incorrect Desktop: ${ctx.app.version}, expected ${expected}`);

  const window = await until(() => BrowserWindow.getAllWindows().find(win => !win.isDestroyed()), "OpenCode window");
  const ui = expression => window.webContents.executeJavaScript(expression);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const wait = (selector, label) => until(() => ui(`!!${find(selector)}`), label);
  const click = selector => ui(`${find(selector)}.click()`);

  await wait('[data-component="composer-editor"]', "routed chat composer");
  const voice = "#opencode-voice-side-dock .voice-dock-settings-btn";
  await wait(voice, "Dictation settings button");
  await click(voice);
  await wait(".opencode-voice-clean-panel", "Dictation settings panel");
  await ui(`${find(".opencode-voice-clean-panel")}.closest('[role=dialog]')
    .querySelector('button[aria-label="Close"],button[aria-label="Schließen"]').click()`);

  const quick = 'button:is([aria-label^="Quick Instructions: Button "],[aria-label^="Schnellanweisungen: Button "])';
  await wait(quick, "Quick Instructions buttons");
  await ui(`window.dispatchEvent(new Event("chrizzelabs-compatibility-open-project-images"))`);
  await wait("#pi-appearance-title", "Project Images editor");

  return ["Quick Instructions buttons rendered", "Dictation settings opened", "Project Images editor opened"];
}

module.exports.default = Plugin.define({
  setup(ctx) {
    const event = "chrizzelabs-compatibility-open-project-images";
    const open = () => ctx.commands.run("opencode-project-images.project-images-open");
    window.addEventListener(event, open);
    return () => window.removeEventListener(event, open);
  },
  main(ctx) {
    const result = process.env.COMPAT_RESULT;
    if (!result) return;
    const write = data => {
      fs.writeFileSync(`${result}.partial`, JSON.stringify(data));
      fs.renameSync(`${result}.partial`, result);
    };
    void check(ctx).then(checks => write({ ok: true, checks }),
      error => write({ ok: false, error: String(error) }));
  },
});
