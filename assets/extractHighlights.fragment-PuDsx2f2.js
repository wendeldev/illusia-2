import{k as r}from"./core-mCoCnsCZ.js";import{h as a}from"./helperFunctions-B5OmKr3Y.js";import"./index-CcV-xA0R.js";import"./quality-CiVceSGg.js";const o="extractHighlightsPixelShader",t=`#include<helperFunctions>
varying vec2 vUV;uniform sampler2D textureSampler;uniform float threshold;uniform float exposure;
#define CUSTOM_FRAGMENT_DEFINITIONS
void main(void) 
{gl_FragColor=texture2D(textureSampler,vUV);float luma=dot(LuminanceEncodeApprox,gl_FragColor.rgb*exposure);gl_FragColor.rgb=step(threshold,luma)*gl_FragColor.rgb;}`;r.ShadersStore[o]||(r.ShadersStore[o]=t);const l=[a];for(const e of l)r.IncludesShadersStore[e.name]||(r.IncludesShadersStore[e.name]=e.shader);const h={name:o,shader:t};export{h as extractHighlightsPixelShader};
