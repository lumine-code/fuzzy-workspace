const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const PACKAGE_NAME = "fuzzy-workspace";
const PACKAGE_PATH = path.join(__dirname, "../..");

describe("fuzzy-workspace bootstrap activation", () => {
  let pack;
  let workspaceElement;

  beforeEach(async () => {
    if (lumine.packages.isPackageLoaded(PACKAGE_NAME)) {
      await lumine.packages.unloadPackage(PACKAGE_NAME);
    }
    workspaceElement = lumine.views.getView(lumine.workspace);
    globalThis.attachToDOM(workspaceElement);
    pack = await lumine.packages.startPackage(PACKAGE_PATH);
  });

  afterEach(async () => {
    if (lumine.packages.isPackageLoaded(PACKAGE_NAME)) {
      await lumine.packages.unloadPackage(PACKAGE_NAME);
    }
  });

  it("keeps the select-list DOM out of activation", () => {
    assert.equal(lumine.packages.getPackageLifecycleState(PACKAGE_NAME), "active");
    assert.notEqual(pack.mainModule, null);
    assert.equal(pack.mainActivated, true);
    assert.equal(pack.mainModule.selectListHost, null);
  });

  it("creates the select list when its toggle command is used", async () => {
    await lumine.commands.dispatch(workspaceElement, "fuzzy-workspace:toggle");

    assert.notEqual(pack.mainModule.selectListHost, null);
    assert.equal(pack.mainModule.selectListHost.isVisible(), true);
    pack.mainModule.selectListHost.hide();
  });
});
