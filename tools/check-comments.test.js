import assert from "node:assert/strict";
import { test } from "node:test";
import { jsComments, shellComments } from "./check-comments.js";

function bodies(comments) {
  return comments.map((comment) => comment.body);
}

test("a slash pair inside a regex is not a javascript comment", () => {
  const text = "const re = /https?:\\/\\//;\nconst n = 1;\nconst klass = /[//]/;\n";
  assert.deepEqual(bodies(jsComments(text)), []);
});

test("a comment inside a template interpolation is reported", () => {
  const text = "const s = `hello ${\n  // real comment\n  1\n}`;\nconst t = `plain // still text`;\n";
  const comments = jsComments(text);
  assert.equal(comments.length, 1);
  assert.match(comments[0].body, /real comment/);
});

test("a hash inside a substitution quote is not a shell comment", () => {
  const text = [
    "echo \"$(echo \"foo # bar\")\"",
    "echo \"`echo \"foo # bar\"`\"",
    "echo $'foo # bar'",
    "echo $((1 + 2))",
    "# real",
    "",
  ].join("\n");
  const comments = shellComments(text);
  assert.deepEqual(bodies(comments), [" real"]);
});

test("a hash inside a nested substitution is not a shell comment", () => {
  const text = "echo \"$(echo \"$(echo \"a # b\")\")\"\n# after\n";
  assert.deepEqual(bodies(shellComments(text)), [" after"]);
});
