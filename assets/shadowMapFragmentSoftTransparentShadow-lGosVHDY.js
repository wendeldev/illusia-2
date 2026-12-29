import{k as r}from"./core-mCoCnsCZ.js";import"./index-CcV-xA0R.js";import"./quality-CiVceSGg.js";const a="shadowMapFragmentSoftTransparentShadow",o=`#if SM_SOFTTRANSPARENTSHADOW==1
if ((bayerDither8(floor(((fragmentInputs.position.xy)%(8.0)))))/64.0>=uniforms.softTransparentShadowSM.x*alpha) {discard;}
#endif
`;r.IncludesShadersStoreWGSL[a]||(r.IncludesShadersStoreWGSL[a]=o);const s={name:a,shader:o};export{s as shadowMapFragmentSoftTransparentShadowWGSL};
