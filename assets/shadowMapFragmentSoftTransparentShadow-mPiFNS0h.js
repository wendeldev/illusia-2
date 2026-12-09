import{k as r}from"./core-BDGuyna4.js";import"./index-CloQVqz2.js";import"./state-FrBBxNQ_.js";const a="shadowMapFragmentSoftTransparentShadow",o=`#if SM_SOFTTRANSPARENTSHADOW==1
if ((bayerDither8(floor(((fragmentInputs.position.xy)%(8.0)))))/64.0>=uniforms.softTransparentShadowSM.x*alpha) {discard;}
#endif
`;r.IncludesShadersStoreWGSL[a]||(r.IncludesShadersStoreWGSL[a]=o);const s={name:a,shader:o};export{s as shadowMapFragmentSoftTransparentShadowWGSL};
