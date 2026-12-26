const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("fuzzy-workspace close lifecycle", () => {
  let main, editor, pane, item;

  beforeEach(async () => {
    globalThis.attachToDOM(lumine.views.getView(lumine.workspace));
    ({ mainModule: main } = await lumine.packages.activatePackage("fuzzy-workspace"));
    editor = await lumine.workspace.open();
    pane = lumine.workspace.paneForItem(editor);
    main.ensureSelectList();
    await main.selectListHost.show();
    item = main.buildItems().find((entry) => entry.paneItem === editor);
  });

  afterEach(async () => {
    await lumine.packages.deactivatePackage("fuzzy-workspace");
  });

  const delayClose = (t) => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const destroyItem = pane.destroyItem.bind(pane);
    t.mock.method(pane, "destroyItem", async (target) => {
      await gate;
      return destroyItem(target);
    });
    const closing = main.performAction("close", { item }).then(
      () => null,
      (error) => error,
    );
    return { release, closing };
  };

  it("closes the editor and refreshes the current list", async (t) => {
    const reload = t.mock.method(main.selectList, "reload");
    await main.performAction("close", { item });
    assert.equal(editor.isDestroyed(), true);
    assert.equal(reload.mock.callCount(), 1);
    assert.equal(
      main.selectList.getItems().some((entry) => entry.paneItem === editor),
      false,
    );
  });

  it("finishes an authorized close without reloading a deactivated list", async (t) => {
    const reload = t.mock.method(main.selectList, "reload");
    const { release, closing } = delayClose(t);
    await lumine.packages.deactivatePackage("fuzzy-workspace");
    release();
    assert.equal(await closing, null);
    assert.equal(editor.isDestroyed(), true);
    assert.equal(reload.mock.callCount(), 0);
  });

  it("does not reload a replacement package generation after an old close", async (t) => {
    const { release, closing } = delayClose(t);
    await lumine.packages.deactivatePackage("fuzzy-workspace");
    ({ mainModule: main } = await lumine.packages.activatePackage("fuzzy-workspace"));
    main.ensureSelectList();
    await main.selectListHost.show();
    const reload = t.mock.method(main.selectList, "reload");
    release();
    assert.equal(await closing, null);
    assert.equal(editor.isDestroyed(), true);
    assert.equal(reload.mock.callCount(), 0);
  });
});
