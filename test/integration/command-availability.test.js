const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const fs = require("node:fs"),
  path = require("node:path");
describe("Workspace file action availability", () => {
  let main, editor;
  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    main = (await lumine.packages.activatePackage("fuzzy-workspace")).mainModule;
    editor = await lumine.workspace.open();
    editor.getBuffer().setPath(path.join(__dirname, "not-yet-written.txt"));
  });
  afterEach(() => {
    if (fs.statSync.mock) fs.statSync.mock.restore();
  });
  it("uses saved file metadata in when but revalidates on execution", async (t) => {
    const window = lumine.workspace.getMainWindow(),
      item = { paneItem: editor, uri: editor.getPath() };
    const stat = t.mock.method(fs, "statSync", () => {
      throw new Error("availability performed I/O");
    });
    assert.equal(main.fileTarget(item, window).path, editor.getPath());
    assert.equal(stat.mock.callCount(), 0);
    const mockResult = { isFile: () => false };
    stat.mock.mockImplementation(() => mockResult);
    const open = t.mock.fn(async () => "");
    const edge = main.consumeOpenExternal({ openExternal: open });
    try {
      await main.performFileAction(item, "external", undefined, window);
    } finally {
      edge.dispose();
    }
    assert.ok(
      stat.mock.calls.some((call) => isDeepStrictEqual(call.arguments, [editor.getPath()])),
    );
    assert.equal(open.mock.callCount(), 0);
  });
});
