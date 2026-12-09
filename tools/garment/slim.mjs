// Сжатие модели для сайта: node tools/garment/slim.mjs in.glb out.glb [доля треугольников, по умолчанию 1]
// Позиции остаются float (шейдер покачивания ткани считает в метрах модели), нормали и развёртка — 16 бит.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { simplify, weld, quantize, reorder, prune } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder } from 'meshoptimizer';
const [,, inp, out, ratio = '1', mo = 'meshopt'] = process.argv;
await MeshoptSimplifier.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(inp);
const count = () => doc.getRoot().listMeshes().flatMap(m => m.listPrimitives()).reduce((s, p) => s + p.getIndices().getCount() / 3, 0);
console.log('tris before', count());
await doc.transform(weld());
if (+ratio < 1) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: +ratio, error: 0.0005, lockBorder: true }));
await doc.transform(prune({ keepAttributes: true }));
console.log('tris after', count());
if (mo === 'meshopt') {
  await doc.transform(reorder({ encoder: MeshoptEncoder, target: 'size' }),
    quantize({ pattern: /^(NORMAL|TEXCOORD_0)$/, patternTargets: /^(NORMAL|TEXCOORD_0)$/, quantizeNormal: 16, quantizeTexcoord: 16 }));
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
}
await io.write(out, doc);
