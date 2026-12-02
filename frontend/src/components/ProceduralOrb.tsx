import { useEffect, useRef } from 'react'

export interface OrbPreset {
  name: string
  accent: string
  glow: string
  swatch: string
}

export const ORB_PRESETS: OrbPreset[] = [
  { name: 'Liquid glass', accent: '#70dce9', glow: '61,162,221', swatch: '#58cde8' },
  { name: 'Dark fluid', accent: '#a18bff', glow: '122,102,255', swatch: '#a18bff' },
  { name: 'Molten metal', accent: '#e9bb70', glow: '196,151,91', swatch: '#e9bb70' },
  { name: 'Orbital network', accent: '#7896ff', glow: '76,99,246', swatch: '#577cff' },
]

const VS_SRC = `#version 300 es
in vec2 a;
void main(){gl_Position=vec4(a,0.,1.);}`

const FS_SRC = `#version 300 es
precision highp float;
out vec4 outColor;
uniform vec2 res,mouse;
uniform float time,blend,fromMode,toMode;
#define PI 3.14159265359
mat2 rot(float a){return mat2(cos(a),-sin(a),sin(a),cos(a));}
float wave(vec3 p){return sin(p.x*3.8+sin(p.z*2.4+time*.42))*sin(p.y*4.1-time*.3)*sin(p.z*3.1+p.x*1.8)+.40*sin(p.x*7.+p.y*4.+time*.51)*cos(p.z*5.-p.y*2.);}
vec3 local(vec3 p){p.xz=rot(time*.12+mouse.x*.36)*p.xz;p.yz=rot(-.22+mouse.y*.19)*p.yz;return p;}
float amp(float m){return m<.5?.038:m<1.5?.105:m<2.5?.071:0.;}
float sdf(vec3 p,float m){vec3 q=local(p);return length(p)-.91-amp(m)*wave(q);}
vec3 normalAt(vec3 p,float m){vec2 e=vec2(.002,0.);return normalize(vec3(sdf(p+e.xyy,m)-sdf(p-e.xyy,m),sdf(p+e.yxy,m)-sdf(p-e.yxy,m),sdf(p+e.yyx,m)-sdf(p-e.yyx,m)));}
vec3 environment(vec3 r,vec3 tint,float m){
  float a=atan(r.z,r.x),v=r.y;
  float strip=exp(-pow((v-.45-.16*sin(a*2.+.5))/.095,2.));
  float strip2=exp(-pow((r.x+.67+.12*sin(r.y*5.))/.095,2.))*smoothstep(-.8,.1,r.y);
  float strip3=exp(-pow((r.x-.76)/.13,2.))*smoothstep(-.7,.15,-r.y);
  float soft=pow(max(0.,dot(r,normalize(vec3(-.65,.85,.25)))),12.);
  float blue=pow(max(0.,dot(r,normalize(vec3(.15,-.7,.65)))),5.);
  vec3 c=vec3(.012,.016,.035)+tint*(strip*.75+strip2*.7+soft*.52)+vec3(.10,.23,.7)*blue*.75+vec3(.85,.91,1.)*strip3*.8;
  if(m<.5)c+=vec3(.7,.95,1.)*pow(strip,3.)*.46;
  return c;
}
float rings(vec3 p){
  vec3 q=local(p);float line=0.;
  for(int i=0;i<9;i++){
    float k=float(i);
    vec3 axis=normalize(vec3(cos(k*2.399),sin(k*1.71)*.95+.12,sin(k*2.399)));
    float d=abs(dot(q,axis));
    line+=1.-smoothstep(.0018,.0085,d);
  }
  return min(1.,line);
}
vec4 render(vec2 uv,float m){
  vec3 ro=vec3(uv.x,uv.y,3.),rd=vec3(0.,0.,-1.);
  float b=dot(ro,rd),c=dot(ro,ro)-1.16*1.16,h=b*b-c;
  float radius=length(uv);
  vec3 tint=m<.5?vec3(.20,.81,.92):m<1.5?vec3(.43,.29,1.):m<2.5?vec3(1.,.64,.20):vec3(.26,.40,1.);
  float halo=exp(-pow((radius-.92)/.18,2.))*.11;
  vec4 bg=vec4(tint*halo,halo*.66);
  if(h<0.)return bg;
  if(m>2.5){
    float hh=.91*.91-dot(uv,uv);if(hh<=0.)return bg;
    float z=sqrt(hh);vec3 p=vec3(uv,z),back=vec3(uv,-z);
    float f=rings(p),g=rings(back);
    float edge=1.-smoothstep(.002,.016,abs(radius-.907));
    float a=max(max(f*.90,g*.39),edge*.75);
    vec3 col=tint*(f*.95+g*.27+edge*.85)+vec3(.18,.22,.65)*pow(f,3.)*.3;
    return vec4(col+bg.rgb,a+bg.a*(1.-a));
  }
  float t=-b-sqrt(h),end=-b+sqrt(h);bool hit=false;vec3 p;
  for(int i=0;i<42;i++){p=ro+rd*t;float d=sdf(p,m);if(d<.002){hit=true;break;}t+=max(d*.68,.002);if(t>end)break;}
  if(!hit)return bg;
  vec3 n=normalAt(p,m),q=local(p),view=vec3(0.,0.,1.),r=reflect(-view,n);
  float facing=clamp(dot(n,view),0.,1.),fres=pow(1.-facing,2.1);
  float lam=max(0.,dot(n,normalize(vec3(-.45,.8,.55))));
  float spec=pow(max(0.,dot(n,normalize(vec3(-.43,.73,.55)))),m<1.5?38.:65.);
  vec3 env=environment(r,tint,m);vec3 col;
  if(m<.5){
    float liquid=sin(q.x*5.+sin(q.z*5.+time*.7)*1.9+q.y*3.)*cos(q.y*5.-q.z*3.+time*.35);
    float caustic=smoothstep(.28,.7,liquid);
    vec3 refr=environment(refract(-view,n,.72),tint,m);
    col=vec3(.006,.014,.027)+env*(.65+fres*.8)+refr*.16+tint*(caustic*.13+fres*.36)+vec3(.7,.95,1.)*spec*.6;
  }else if(m<1.5){
    col=vec3(.008,.008,.021)+tint*(lam*.055+fres*.54)+env*.33+spec*tint*.23;
    col+=tint*pow(max(0.,dot(n,normalize(vec3(-.5,.7,-.25)))),3.)*.18;
  }else{
    col=vec3(.013,.012,.019)+env*.85+tint*(fres*.23+lam*.025)+vec3(1.,.85,.52)*spec*.8;
  }
  col+=tint*pow(1.-facing,7.)*.35;col=1.-exp(-col*1.55);
  return vec4(col,1.);
}
void main(){
  vec2 uv=(gl_FragCoord.xy-res*.5)/(res.y*.5);
  uv.y+=.10;uv.x-=mouse.x*.025;uv.y+=mouse.y*.018;
  if(blend>.999){outColor=render(uv,toMode);return;}
  vec4 a=render(uv,fromMode);vec4 b=render(uv,toMode);
  outColor=mix(a,b,smoothstep(0.,1.,blend));
}`

interface ProceduralOrbProps {
  variant?: 'hero' | 'compact' | 'agent'
  mode?: number
  active?: boolean
  pulseKey?: number
  mouseTarget?: { x: number; y: number }
  onRenderModeChange?: (label: string) => void
  className?: string
}

export function ProceduralOrb({
  variant = 'hero',
  mode = 0,
  active = false,
  pulseKey = 0,
  mouseTarget,
  onRenderModeChange,
  className = '',
}: ProceduralOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const stateRef = useRef({
    fromMode: mode,
    toMode: mode,
    blend: 1,
    active,
    boost: 0,
    tx: 0,
    ty: 0,
  })

  useEffect(() => {
    const s = stateRef.current
    if (s.toMode !== mode) {
      s.fromMode = s.toMode
      s.toMode = mode
      s.blend = 0
    }
    s.active = active
    if (mouseTarget) {
      s.tx = mouseTarget.x
      s.ty = mouseTarget.y
    }
  }, [mode, active, mouseTarget])

  useEffect(() => {
    if (pulseKey > 0) {
      stateRef.current.boost = 1.0
    }
  }, [pulseKey])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    let gl: WebGL2RenderingContext | null = null
    let program: WebGLProgram | null = null
    let uniforms: Record<string, WebGLUniformLocation | null> = {}
    let ready = false

    try {
      gl = canvas.getContext('webgl2', {
        alpha: true,
        premultipliedAlpha: false,
        antialias: false,
        preserveDrawingBuffer: false,
        powerPreference: 'low-power',
      })
      if (!gl) throw new Error('WebGL2 unavailable')

      const compileShader = (type: number, src: string) => {
        const s = gl!.createShader(type)!
        gl!.shaderSource(s, src)
        gl!.compileShader(s)
        if (!gl!.getShaderParameter(s, gl!.COMPILE_STATUS)) {
          throw new Error(gl!.getShaderInfoLog(s) || 'Shader error')
        }
        return s
      }

      program = gl.createProgram()!
      gl.attachShader(program, compileShader(gl.VERTEX_SHADER, VS_SRC))
      gl.attachShader(program, compileShader(gl.FRAGMENT_SHADER, FS_SRC))
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(program) || 'Program link error')
      }
      gl.useProgram(program)
      const buf = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
      const loc = gl.getAttribLocation(program, 'a')
      gl.enableVertexAttribArray(loc)
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
      uniforms = Object.fromEntries(
        ['res', 'mouse', 'time', 'blend', 'fromMode', 'toMode'].map((k) => [
          k,
          gl!.getUniformLocation(program!, k),
        ]),
      )
      ready = true
      onRenderModeChange?.('Live procedural render')
    } catch {
      ready = false
      onRenderModeChange?.('CSS fallback')
    }

    if (!ready) return

    const reduce =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    let rafId = 0
    let prev = 0
    let frame = 0
    let elapsed = 0
    let px = 0
    let py = 0

    const tick = (now: number) => {
      rafId = window.requestAnimationFrame(tick)
      const dt = prev ? Math.min((now - prev) / 1000, 0.05) : 0
      prev = now
      if (document.hidden) return

      const s = stateRef.current
      s.boost = Math.max(0, s.boost - dt * 0.75)
      if (!reduce) {
        const speed = s.active ? 3.4 : 1.0 + s.boost * 2.2
        elapsed += dt * speed
      }
      s.blend = Math.min(1, s.blend + dt * (s.active ? 1.4 : 0.9))

      const targetX = s.active ? Math.sin(elapsed * 1.15) * 0.65 : s.tx
      const targetY = s.active ? Math.cos(elapsed * 0.85) * 0.45 : s.ty
      px += (targetX - px) * 0.06
      py += (targetY - py) * 0.06

      if (now - frame < 1000 / 45) return
      frame = now

      const rect = canvas.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return

      const scale = Math.min(window.devicePixelRatio || 1, 1.25, 780 / Math.max(rect.width, rect.height))
      const w = Math.max(1, Math.round(rect.width * scale))
      const h = Math.max(1, Math.round(rect.height * scale))
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
        gl!.viewport(0, 0, w, h)
      }

      gl!.uniform2f(uniforms.res, w, h)
      gl!.uniform2f(uniforms.mouse, reduce ? 0 : px, reduce ? 0 : py)
      gl!.uniform1f(uniforms.time, elapsed)
      gl!.uniform1f(uniforms.blend, s.blend)
      gl!.uniform1f(uniforms.fromMode, s.fromMode)
      gl!.uniform1f(uniforms.toMode, s.toMode)
      gl!.drawArrays(gl!.TRIANGLES, 0, 3)
    }

    rafId = window.requestAnimationFrame(tick)
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [onRenderModeChange])

  return (
    <div className={`orb-stage ${variant} ${className}`}>
      <canvas ref={canvasRef} className="orb-canvas" aria-hidden="true" />
      <div className="fallback" aria-hidden="true" />
    </div>
  )
}
