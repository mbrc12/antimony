const ts = require('typescript');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { getDefaultConfig } = require('expo/metro-config');
const { transform: transformExpo, getCacheKey: getExpoCacheKey } = require(getDefaultConfig(require('node:path').join(__dirname, '..')).transformer.babelTransformerPath);

// Let Metro track browser modules as ordinary dependencies. Compile one module
// at a time so edits to a transitive dependency need no separate watcher or cache.
function compileBrowserModule(source, filename) {
  const { outputText: code, diagnostics } = ts.transpileModule(source, {
    fileName: filename,
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      alwaysStrict: true,
    },
  });
  const errors = diagnostics.filter(({ category }) => category === ts.DiagnosticCategory.Error);
  if (errors.length) {
    const messages = errors.map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, '\n'));
    throw new Error(`${filename}: ${messages.join('\n')}`);
  }
  const imports = new Set();
  const ast = ts.createSourceFile(filename + '.js', code, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
  function visit(node) {
    const isRequire = ts.isCallExpression(node)
      && ts.isIdentifier(node.expression)
      && node.expression.text === 'require';
    if (isRequire) {
      const argument = node.arguments[0];
      const isLocalModule = argument
        && ts.isStringLiteral(argument)
        && /^\.\/[\w-]+$/.test(argument.text);
      if (!isLocalModule) {
        throw new Error(`${filename}: browser runtime imports must name a relative module in its own folder`);
      }
      imports.add(argument.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return { code, imports: [...imports] };
}

function transform(input) {
  if (!/(?:^|[/\\])src[/\\]reader[/\\]web-runtime[/\\][^/\\]+\.ts$/.test(input.filename)) return transformExpo(input);
  const { code, imports } = compileBrowserModule(input.src, input.filename);
  const dependencies = imports.map((name) => `[${JSON.stringify(name)}, require(${JSON.stringify(name)}).browserModule]`);
  const src = `exports.browserModule = { code: ${JSON.stringify(code)}, dependencies: [${dependencies.join(', ')}] };`;
  return transformExpo({ ...input, src });
}

function getCacheKey(options) {
  return createHash('sha256').update(getExpoCacheKey?.(options) ?? '').update(ts.version).update(readFileSync(__filename)).digest('hex');
}

module.exports = { compileBrowserModule, transform, getCacheKey };
