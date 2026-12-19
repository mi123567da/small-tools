// Use precompiled day/night branches. The default background supplied to
// shaders in Terminal can be transparent black in both application themes.
#define LIGHT_MODE 0
Texture2D frame : register(t0);
bool eq(float3 c, float3 bg) { return all(abs(c-bg)<0.51); }
// 1 = input, 2 = prompt history, 3/4 = add/delete, 5/6 = line nos, 7 = selection
int stale(float3 c) {
#if LIGHT_MODE
    if (eq(c,float3(49,54,64)) || eq(c,float3(41,41,41))) return 1;
    if (eq(c,float3(58,63,72)) || eq(c,float3(58,63,73)) || eq(c,float3(33,39,49))) return 2;
    if (eq(c,float3(33,58,43))) return 3;
    if (eq(c,float3(74,34,29))) return 4;
    if (eq(c,float3(99,168,248))) return 7;
#else
    if (eq(c,float3(237,239,241))) return 1;
    if (eq(c,float3(242,244,246)) || eq(c,float3(234,236,239))) return 2;
    if (eq(c,float3(218,251,225))) return 3;
    if (eq(c,float3(255,235,233))) return 4;
    if (eq(c,float3(172,238,187))) return 5;
    if (eq(c,float3(255,206,203))) return 6;
    if (eq(c,float3(164,205,251))) return 7;
#endif
    return 0;
}
// Use the same selection test for a fill and for nearby glyph samples.
// A lone blue pixel must not tint the surrounding text.
bool hasSelectionNeighbor(int2 p, float3 c) {
    float4 left=frame.Load(int3(p-int2(3,0),0));
    float4 right=frame.Load(int3(p+int2(3,0),0));
    return (left.a>=0.999 && eq(left.rgb*255,c)) ||
           (right.a>=0.999 && eq(right.rgb*255,c));
}
float3 fillFor(int k) {
#if LIGHT_MODE
    if(k==1) return float3(237,239,241);
    if(k==2) return float3(242,244,246);
    if(k==3) return float3(218,251,225);
    if(k==4) return float3(255,235,233);
    return float3(164,205,251);
#else
    if(k==1) return float3(49,54,64);
    if(k==2) return float3(58,63,72);
    if(k==3) return float3(33,58,43);
    if(k==4) return float3(74,34,29);
    if(k==5) return float3(38,79,54);
    if(k==6) return float3(99,46,43);
    return float3(99,168,248);
#endif
}
float4 main(float4 pos:SV_POSITION,float2 uv:TEXCOORD):SV_TARGET {
    int2 p=(int2)pos.xy;
    float4 v=frame.Load(int3(p,0));
    // Leave normal text, the transparent canvas and its antialiasing alone.
    if(v.a<0.999) return v;
    float3 c=v.rgb*255;
    int kind=stale(c);
    [branch] if(kind==7) {
        if(!hasSelectionNeighbor(p,c)) return v;
    }
    if(kind) return float4(fillFor(kind)/255,1);
    if(eq(c,float3(20,121,212)) || eq(c,float3(135,199,255))) return v;
    // Match antialiased glyphs only on a nearby, known stale fill.
    float3 old=0;
    [loop] for(int i=0;i<12;i++){
        int r = i < 4 ? 2 : (i<8 ? 5 : 10);
        int2 off = ((i & 2)==0) ? int2(r,0) : int2(0,r);
        int2 neighbor=p+((i&1)==0?off:-off);
        float4 q=frame.Load(int3(neighbor,0));
        if(q.a<0.999) continue;
        old=q.rgb*255;
        kind=stale(old);
        [branch] if(kind==7) {
            if(!hasSelectionNeighbor(neighbor,old)) kind=0;
        }
        if(kind) break;
    }
    if(!kind) return v;
    float3 dst=fillFor(kind);
    float3 weights=float3(.25,.65,.1);
    float3 delta=c-old;
    float lum=dot(delta,weights);
    float3 hue=delta-lum;
#if LIGHT_MODE
    float3 ink=float3(29,41,59);
    float intensity=saturate(abs(lum)/146);
    if (kind==7) intensity=saturate(abs(lum)/134);
#else
    float3 ink=float3(220,229,242);
    float intensity=saturate(abs(lum)/196);
    if (kind==7) { ink=float3(12,27,48); intensity=saturate(abs(lum)/150); }
#endif
    float3 result=lerp(dst,ink,intensity) + clamp(hue*.86,-64,64);
    return float4(saturate(result/255),1);
}
