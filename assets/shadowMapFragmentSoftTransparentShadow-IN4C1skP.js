import{k as r}from"./core-BDGuyna4.js";import"./index-CloQVqz2.js";import"./state-FrBBxNQ_.js";const a="shadowMapFragmentSoftTransparentShadow",o=`#if SM_SOFTTRANSPARENTSHADOW==1
if ((bayerDither8(floor(mod(gl_FragCoord.xy,8.0))))/64.0>=softTransparentShadowSM.x*alpha) discard;
#endif
`;r.IncludesShadersStore[a]||(r.IncludesShadersStore[a]=o);const s={name:a,shader:o};export{s as shadowMapFragmentSoftTransparentShadow};
