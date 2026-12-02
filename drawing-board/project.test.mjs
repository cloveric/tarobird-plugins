import assert from "node:assert/strict";
import { test } from "node:test";
import { packProject, unpackProject } from "./project.mjs";

function projectWithStroke(points) {
  return {
    active: "layer-1", transparent: true,
    layers: [{
      id: "layer-1", name: "长笔画", visible: true, image: null,
      actions: [{ tool: "pen", color: "#182026", size: 5, opacity: 1, points, fill: false, text: "" }],
    }],
  };
}

test("a saved continuous stroke with more than 40,000 samples reopens", async () => {
  const project = projectWithStroke(Array.from({ length: 40_001 }, (_, i) => ({
    x: (i % 500) * 2, y: Math.floor(i / 500) * 2, p: .5,
  })));
  assert.deepEqual(await unpackProject(packProject(project)), project);
});

test("projects above the shared point limit cannot be saved as unreadable files", async () => {
  const project = projectWithStroke(Array(300_001).fill({ x: 400, y: 400, p: 1 }));
  assert.throws(() => packProject(project), /Invalid drawing file/);
  const data = { ...project, format: "tarobird-drawing", version: 1, width: 1200, height: 900 };
  await assert.rejects(unpackProject(JSON.stringify(data)), /Invalid drawing file/);
});
