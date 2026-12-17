import { test } from "node:test";
import assert from "node:assert/strict";
import {
  attributeError,
  parseAttributes,
} from "../src/lib/listing-attributes.ts";
import { defaultCategories } from "../../api/src/categories/categories.seed.ts";

const cases = [
  [
    "cars",
    { make: "BMW", model: "001", year: "2023", condition: "Used" },
    [
      { make: " " },
      { year: "20xx" },
      { year: "1e999" },
      { condition: "Retired" },
    ],
  ],
  [
    "apartments",
    { propertyType: "Apartment", area: "100.5", furnished: false },
    [
      { propertyType: "" },
      { propertyType: "Flat" },
      { area: "large" },
      { furnished: "no" },
    ],
  ],
  [
    "jobs",
    { jobType: "Contract", experience: "Entry", salary: "0" },
    [{ jobType: "Unknown" }, { experience: "Junior" }, { salary: "NaN" }],
  ],
];
for (const [slug, values, invalid] of cases) {
  const fields = defaultCategories.find((item) => item.slug === slug)
    .schemaDefinition.fields;
  test(
    slug + " validates draft and edit values and serializes field types",
    () => {
      assert.equal(attributeError(fields, values), null);
      for (const patch of invalid)
        assert.ok(
          attributeError(fields, { ...values, ...patch }),
          JSON.stringify(patch),
        );
      const form = new FormData();
      for (const { key, type } of fields) {
        form.set("attributeType:" + key, type);
        form.set("attribute:" + key, String(values[key] ?? ""));
      }
      const data = parseAttributes(form);
      assert.equal(attributeError(fields, data), null);
      for (const [key, value] of Object.entries(values)) {
        const type = fields.find((f) => f.key === key).type;
        assert.equal(data[key], type === "number" ? Number(value) : value);
      }
    },
  );
}
test("required toggles need an explicit answer and false is valid", () => {
  const fields = [
    { key: "onsite", label: "On site", required: true, type: "toggle" },
  ];
  assert.ok(attributeError(fields, {}));
  assert.equal(attributeError(fields, { onsite: false }), null);
});
test("a changed dropdown rejects a draft selection and preserves string option types", () => {
  const form = new FormData();
  form.set("attributeType:code", "select");
  form.set("attribute:code", "false");
  const data = parseAttributes(form);
  assert.equal(data.code, "false");
  assert.ok(
    attributeError(
      [{ type: "select", key: "code", label: "Code", options: ["true"] }],
      data,
    ),
  );
});
