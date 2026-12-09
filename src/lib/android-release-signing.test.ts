import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const script = readFileSync(new URL("../../scripts/build-android.sh", import.meta.url), "utf8");

test("Android release build refuses to silently generate a new Play upload key", () => {
  assert.match(script, /stockr-upload\.jks/);
  assert.match(script, /key\.properties/);
  assert.match(script, /will not generate a new upload key automatically/);
  assert.match(script, /npm run android:keystore/);
  assert.equal(script.includes('bash "$ROOT/scripts/create-keystore.sh"'), false);
});
