"use strict";

const fs = require("node:fs");
const path = require("node:path");

const threeEntry = require.resolve("three");
const threeModule = path.join(path.dirname(threeEntry), "three.module.js");
const destinationDir = path.join(__dirname, "..", "public", "vendor");
const destination = path.join(destinationDir, "three.module.js");

if (!fs.existsSync(threeModule)) {
  throw new Error("Three.js module bundle was not found at " + threeModule);
}

fs.mkdirSync(destinationDir, { recursive: true });
fs.copyFileSync(threeModule, destination);
console.log("Copied Three.js module to public/vendor/three.module.js");
