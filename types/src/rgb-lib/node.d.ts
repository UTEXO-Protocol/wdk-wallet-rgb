/**
 * Loads rgb-lib, an optional peer dependency, explaining what to do when it is missing or its addon is not built.
 *
 * @param {(id: string) => any} require - The require to load it with.
 * @param {{ platform: string, arch: string, version: string }} [runtime] - The platform, arch and Node.js version.
 * @returns {any} rgb-lib's exports.
 */
export function loadRgbLib(require: (id: string) => any, runtime?: {
    platform: string;
    arch: string;
    version: string;
}): any;
declare const _default: any;
export default _default;
