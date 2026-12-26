/*
 * v0.8.9 — declarations for the two packages that ship none.
 *
 * `three` has no bundled types at the version we pin, and `@types/three` is a
 * large dependency to add for code that only forwards the namespace straight
 * into Vanta without touching it. `vanta` ships no types at all.
 *
 * Deliberately `unknown` rather than `any`: the one place that consumes these
 * casts explicitly, which keeps the cast visible at the call site instead of
 * letting an untyped value spread silently through the module.
 */
declare module 'three';
declare module 'vanta/dist/vanta.fog.min';
