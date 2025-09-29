// App.jsx — Z/Q/S/D (Nord/Ouest/Sud/Est) pour déplacer l’avion
// + cap auto, recentrage globe, panneau météo au clic
// + popup d’aide en haut-droite (non-modal)

// Dépendances: three, @react-three/fiber, @react-three/drei
import React, { useMemo, useRef, useState, forwardRef, useEffect } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import {
  OrbitControls,
  useTexture,
  KeyboardControls,
  useKeyboardControls,
  useFBX
} from '@react-three/drei'
import * as THREE from 'three'

// ----------------- Capitales (échantillon) -----------------
const CAPITALS = [
  { name: 'Nouméa',        lat: -22.2758, lon: 166.4580, country: 'New Caledonia' },
  { name: 'Paris',         lat: 48.8566,  lon:   2.3522, country: 'France' },
  { name: 'London',        lat: 51.5074,  lon:  -0.1278, country: 'United Kingdom' },
  { name: 'Tokyo',         lat: 35.6762,  lon: 139.6503, country: 'Japan' },
  { name: 'Sydney',        lat: -33.8688, lon: 151.2093, country: 'Australia' },
  { name: 'New York',      lat: 40.7128,  lon: -74.0060, country: 'USA' },
  { name: 'Beijing',       lat: 39.9042,  lon: 116.4074, country: 'China' },
  { name: 'Brasília',      lat: -15.7939, lon: -47.8828, country: 'Brazil' },
  { name: 'Wellington',    lat: -41.2866, lon: 174.7762, country: 'New Zealand' },
]

// ----------------- Helpers & const -----------------
const DEG2RAD = Math.PI / 180
const RAD2DEG = 180 / Math.PI
const LON_OFFSET_DEG = 90 // mets 0 si ton earth_2k.jpg est centrée sur Greenwich

function normalizeLon(lon) { return ((lon + 180) % 360 + 360) % 360 - 180 }
function latLonToVec3(lat, lon, r = 1) {
  const phi = (90 - lat) * DEG2RAD
  const theta = (lon + LON_OFFSET_DEG) * DEG2RAD
  const x = r * Math.sin(phi) * Math.sin(theta)
  const y = r * Math.cos(phi)
  const z = r * Math.sin(phi) * Math.cos(theta)
  return [x, y, z]
}
function vec3ToLatLon(x, y, z) {
  const r = Math.sqrt(x*x + y*y + z*z)
  const lat = Math.asin(y / r) * RAD2DEG
  const lonRaw = Math.atan2(x, z) * RAD2DEG
  const lon = normalizeLon(lonRaw - LON_OFFSET_DEG)
  return { lat, lon }
}

// vitesse (distance angulaire rad/s)
const MOVE_SPEED = THREE.MathUtils.degToRad(25)

// ----------------- Open-Meteo -------------------
async function fetchWeather(lat, lon) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}`
    + `&current_weather=true&hourly=temperature_2m,wind_speed_10m,precipitation,weather_code`
    + `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto`
  const res = await fetch(url)
  if (!res.ok) throw new Error('Open-Meteo request failed')
  return await res.json()
}

// ----------------- Terre ------------------------
function Earth({ onPick, worldRef }) {
  const tex = useTexture('/earth_2k.jpg')
  return (
    <mesh
      onPointerDown={(e)=>{
        const inv = new THREE.Matrix4().copy(worldRef.current.matrixWorld).invert()
        const p = e.point.clone().applyMatrix4(inv)
        const { lat, lon } = vec3ToLatLon(p.x, p.y, p.z)
        onPick({ lat, lon, name: `Point @ ${lat.toFixed(2)}, ${lon.toFixed(2)}` })
        e.stopPropagation()
      }}>
      <sphereGeometry args={[1, 96, 96]} />
      <meshStandardMaterial map={tex} metalness={0} roughness={1} />
    </mesh>
  )
}

// ----------------- Marqueurs --------------------
function CapitalMarkers({ onPick }) {
  const markers = useMemo(()=> CAPITALS.map(c => ({...c, pos: latLonToVec3(c.lat, c.lon, 1.01)})), [])
  return (
    <group>
      {markers.map(m => (
        <mesh key={m.name} position={m.pos} onClick={(e)=>{e.stopPropagation(); onPick(m)}}>
          <sphereGeometry args={[0.015, 12, 12]} />
          <meshStandardMaterial color="#ffcc00" />
        </mesh>
      ))}
    </group>
  )
}

// ----------------- Avion FBX + textures PBR ----
const FBX_URL = '/models/floatplane.fbx'
const TEX_DIR = '/textures/plane/'
const BASE_ROT = { pitch: 0, yaw: Math.PI, roll: 0 } // ajuste si besoin

const AirplaneFBX = forwardRef(function AirplaneFBX(
  { lat, lon, headingRad, bankRef },
  ref
) {
  const fbx = useFBX(FBX_URL)
  const colorMap     = useTexture(TEX_DIR + 'floatplane_mat_bcolor.png')
  const normalMap    = useTexture(TEX_DIR + 'floatplane_Normal.png')
  const roughnessMap = useTexture(TEX_DIR + 'floatplane_Roughness.png')
  const metalnessMap = useTexture(TEX_DIR + 'floatplane_Metallic.png')

  useEffect(()=> {
    if (colorMap) { colorMap.colorSpace = THREE.SRGBColorSpace; colorMap.flipY = false }
    ;[normalMap, roughnessMap, metalnessMap].forEach(t => { if (t) t.flipY = false })
  }, [colorMap, normalMap, roughnessMap, metalnessMap])

  useEffect(() => {
    const material = new THREE.MeshStandardMaterial({
      map: colorMap || null,
      normalMap: normalMap || null,
      roughnessMap: roughnessMap || null,
      metalnessMap: metalnessMap || null,
      roughness: roughnessMap ? 1.0 : 0.8,
      metalness: metalnessMap ? 1.0 : 0.0
    })
    fbx.traverse(o => { if (o.isMesh) o.material = material })
  }, [fbx, colorMap, normalMap, roughnessMap, metalnessMap])

  // Pose + orientation tangentielle : forward = nord*cos(θ) + est*sin(θ), 0 = Nord
  const r = 1.01
  const { pos, quat } = useMemo(() => {
    const p = new THREE.Vector3(...latLonToVec3(lat, lon, r))
    const up = p.clone().normalize()
    const north = new THREE.Vector3(0,1,0).projectOnPlane(up).normalize()
    if (north.lengthSq() < 1e-8) north.set(0,0,1)
    const east = new THREE.Vector3().crossVectors(north, up).normalize()
    const forward = new THREE.Vector3()
      .copy(north).multiplyScalar(Math.cos(headingRad))
      .add(east.clone().multiplyScalar(Math.sin(headingRad)))
      .normalize()
    const z = forward.clone().multiplyScalar(-1)
    const x = new THREE.Vector3().crossVectors(up, z).normalize()
    const y = new THREE.Vector3().crossVectors(z, x).normalize()
    const m = new THREE.Matrix4().makeBasis(x, y, z)
    const q = new THREE.Quaternion().setFromRotationMatrix(m)
    return { pos: p, quat: q }
  }, [lat, lon, headingRad])

  return (
    <group ref={ref} position={pos} quaternion={quat}>
      <group ref={bankRef}>
        <group rotation={[BASE_ROT.pitch, BASE_ROT.yaw, BASE_ROT.roll]}>
          <primitive object={fbx} scale={0.001} />
        </group>
      </group>
    </group>
  )
})

// ----------------- Panneau météo ---------------
function SlidePanel({ open, onClose, selection, weather, loading, error }) {
  return (
    <div className={`panel ${open ? 'open' : ''}`}>
      <div className="panel-header">
        <strong>Infos météo</strong>
        <button onClick={onClose} aria-label="Fermer">×</button>
      </div>
      <div className="panel-body">
        {!selection && <p>Sélectionnez une capitale ou cliquez n'importe où sur le globe.</p>}
        {selection && <>
          <div className="loc">
            <div className="title">{selection.name || 'Point personnalisé'}</div>
            <div className="coords">lat {selection.lat.toFixed(3)} · lon {selection.lon.toFixed(3)}</div>
            {selection.country && <div className="country">{selection.country}</div>}
          </div>
          {loading && <p>Chargement météo…</p>}
          {error && <p className="err">{String(error)}</p>}
          {weather?.current_weather && (
            <div className="now">
              <div className="row"><span>Température</span><b>{weather.current_weather.temperature} °C</b></div>
              <div className="row"><span>Vent</span><b>{weather.current_weather.windspeed} m/s</b></div>
              <div className="row"><span>Direction</span><b>{weather.current_weather.winddirection}°</b></div>
            </div>
          )}
          {weather?.daily && (
            <div className="daily">
              <div className="sub">Prévisions 7 jours</div>
              <ul>
                {weather.daily.time?.slice(0,7).map((d,i)=>(
                  <li key={d}>
                    <span>{d}</span>
                    <b>{weather.daily.temperature_2m_min[i]}° / {weather.daily.temperature_2m_max[i]}°</b>
                    <em> · pluie {weather.daily.precipitation_sum[i]} mm</em>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>}
      </div>
      <style>{`
        .panel{position:fixed;top:0;left:0;height:100vh;width:360px;max-width:92vw;background:#0f1219;color:#e6edf3;border-right:1px solid #1b2230;transform:translateX(-100%);transition:transform .25s ease;z-index:20}
        .panel.open{transform:translateX(0)}
        .panel-header{display:flex;align-items:center;justify-content:space-between;padding:12px 14px;border-bottom:1px solid #1b2230}
        .panel-header button{background:transparent;border:none;color:#9aa4b2;font-size:22px;cursor:pointer}
        .panel-body{padding:12px 14px}
        .title{font-size:16px;font-weight:700}
        .coords,.country{color:#9aa4b2;margin-top:2px}
        .now{margin-top:10px;padding:8px;border:1px solid #1b2230;border-radius:10px}
        .row{display:flex;justify-content:space-between;padding:4px 2px}
        .daily{margin-top:12px}
        .daily .sub{color:#9aa4b2;margin-bottom:6px}
        .daily ul{list-style:none;margin:0;padding:0;display:grid;gap:4px}
        .daily li{display:flex;justify-content:space-between;gap:6px;padding:6px 8px;border:1px solid #1b2230;border-radius:8px}
        .err{color:#ff6b6b}
      `}</style>
    </div>
  )
}

// ----------------- Aide (popup en haut-droite) ---------------
function HelpPopup({ open, setOpen }) {
  useEffect(() => {
    // première visite: ouvrir puis mémoriser
    if (open === null) {
      const seen = localStorage.getItem('helpSeen') === '1'
      setOpen(!seen)
    }
  }, [open, setOpen])

  function close() {
    localStorage.setItem('helpSeen','1')
    setOpen(false)
  }

  return (
    <>
      <button
        className="help-toggle"
        aria-haspopup="dialog"
        aria-expanded={!!open}
        aria-controls="help-pop"
        onClick={()=> setOpen(o => !o)}
        title="Aide (commandes)"
      >?</button>

      {open && (
        <div
          id="help-pop"
          className="help-card"
          role="dialog" aria-modal="false" aria-labelledby="help-title"
        >
          <div className="help-header">
            <strong id="help-title">Commandes</strong>
            <button onClick={close} aria-label="Fermer l’aide">×</button>
          </div>
          <ul className="help-list">
            <li><b> ↑ </b> : Nord</li>
            <li><b> ← </b> : Ouest</li>
            <li><b> ↓ </b> : Sud</li>
            <li><b> → </b> : Est</li>
            <li>Cliquer sur une capitale ou sur la carte pour ouvrir la météo</li>
          </ul>
        </div>
      )}

      <style>{`
        .help-toggle{
          position:fixed; top:12px; right:12px; width:36px; height:36px;
          border-radius:999px; border:1px solid #2a3244; background:#131827; color:#e6edf3;
          font-weight:700; cursor:pointer; z-index:30
        }
        .help-card{
          position:fixed; top:58px; right:12px; width:260px; max-width:90vw;
          background:#0f1219; color:#e6edf3; border:1px solid #2a3244; border-radius:12px;
          box-shadow:0 10px 30px rgba(0,0,0,.35); padding:10px; z-index:29
        }
        .help-header{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px}
        .help-header button{background:transparent;border:none;color:#9aa4b2;font-size:20px;cursor:pointer}
        .help-list{list-style:none; padding:0; margin:0; display:grid; gap:4px; font-size:14px}
        .help-list b{font-weight:700}
      `}</style>
    </>
  )
}

// ----------------- Contrôleur déplacement ZQSD ----------
function FlightController({ worldRef, planeBankRef, setPlane }) {
  const [, get] = useKeyboardControls()
  useFrame((_, dt) => {
    const state = get()
    const north = (state.north ? 1 : 0) - (state.south ? 1 : 0) // Z - S
    const east  = (state.east  ? 1 : 0) - (state.west  ? 1 : 0) // D - Q

    // roulis / pitch visuels
    if (planeBankRef.current){
      const MAX_ROLL = THREE.MathUtils.degToRad(25)
      const MAX_PITCH = THREE.MathUtils.degToRad(12)
      const damp = 8
      const targetRoll  = -east * MAX_ROLL
      const targetPitch =  north * MAX_PITCH
      planeBankRef.current.rotation.z = THREE.MathUtils.damp(planeBankRef.current.rotation.z, targetRoll,  damp, dt)
      planeBankRef.current.rotation.x = THREE.MathUtils.damp(planeBankRef.current.rotation.x, targetPitch, damp, dt)
    }

    if (north === 0 && east === 0) return

    setPlane(prev => {
      const φ1 = prev.lat * DEG2RAD
      const λ1 = prev.lon * DEG2RAD
      const θ  = Math.atan2(east, north) // cap selon entrée (0 = Nord)
      const mag = Math.hypot(east, north)
      const δ = MOVE_SPEED * dt * Math.min(1, mag)

      const sinφ1 = Math.sin(φ1), cosφ1 = Math.cos(φ1)
      const sinδ  = Math.sin(δ),  cosδ  = Math.cos(δ)
      const sinθ  = Math.sin(θ),  cosθ  = Math.cos(θ)

      const φ2 = Math.asin(sinφ1 * cosδ + cosφ1 * sinδ * cosθ)
      const λ2 = λ1 + Math.atan2(sinθ * sinδ * cosφ1, cosδ - sinφ1 * Math.sin(φ2))

      const newLat = THREE.MathUtils.clamp(φ2 * RAD2DEG, -89.999, 89.999)
      const newLon = normalizeLon(λ2 * RAD2DEG)

      // recentrage du globe sur la nouvelle position
      if (worldRef.current){
        const up = new THREE.Vector3(...latLonToVec3(newLat, newLon, 1)).normalize()
        const n  = new THREE.Vector3(0,1,0).projectOnPlane(up).normalize()
        if (n.lengthSq() < 1e-8) n.set(0,0,1)
        const e  = new THREE.Vector3().crossVectors(n, up).normalize()
        const B  = new THREE.Matrix4().makeBasis(e, n, up)
        const targetQ = new THREE.Quaternion().setFromRotationMatrix(B).invert()
        worldRef.current.quaternion.slerp(targetQ, Math.min(1, 10*dt))
      }

      return { lat: newLat, lon: newLon, headingRad: θ }
    })
  })
  return null
}

// ----------------- Scène ------------------------
function Scene({ onPick, worldRef, planeRef, planeBankRef, plane }) {
  return (
    <>
      <ambientLight intensity={0.7} />
      <directionalLight position={[3,2,2]} intensity={0.8} />
      <group ref={worldRef}>
        <Earth onPick={onPick} worldRef={worldRef} />
        <CapitalMarkers onPick={onPick} />
        <AirplaneFBX
          ref={planeRef}
          bankRef={planeBankRef}
          lat={plane.lat}
          lon={plane.lon}
          headingRad={plane.headingRad}
        />
      </group>
      <OrbitControls enableDamping makeDefault enableRotate={false} enablePan={false} />
    </>
  )
}

export default function App(){
  const [selection, setSelection] = useState(null)
  const [weather, setWeather] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const worldRef = useRef()
  const planeRef = useRef()
  const planeBankRef = useRef()
  const [helpOpen, setHelpOpen] = useState(null) // null: indéterminé → auto open 1re visite

  // Spawn à Nouméa
  const [plane, setPlane] = useState({
    lat: -22.2758,
    lon: 166.4580,
    headingRad: 0, // 0 = Nord
  })

  async function handlePick(sel){
    // clic = affiche météo
    setSelection(sel); setWeather(null); setError(null); setLoading(true)
    try { setWeather(await fetchWeather(sel.lat, sel.lon)) }
    catch (err) { setError(err.message || 'Erreur inconnue') }
    finally { setLoading(false) }
  }

  // Recentrage initial
  useEffect(() => {
    if (!worldRef.current) return
    const up = new THREE.Vector3(...latLonToVec3(plane.lat, plane.lon, 1)).normalize()
    const n  = new THREE.Vector3(0,1,0).projectOnPlane(up).normalize()
    if (n.lengthSq() < 1e-8) n.set(0,0,1)
    const e  = new THREE.Vector3().crossVectors(n, up).normalize()
    const B  = new THREE.Matrix4().makeBasis(e, n, up)
    const q  = new THREE.Quaternion().setFromRotationMatrix(B).invert()
    worldRef.current.quaternion.copy(q)
  }, []) // une fois

  return (
    <div style={{ width:'100%', height:'100vh', background:'#0b0d12' }}>
      <KeyboardControls map={[
        { name: 'north', keys: ['KeyZ','ArrowUp'] },
        { name: 'south', keys: ['KeyS','ArrowDown'] },
        { name: 'west',  keys: ['KeyQ','ArrowLeft'] },
        { name: 'east',  keys: ['KeyD','ArrowRight'] },
      ]}>
        <Canvas camera={{ position:[0,0,2.6], fov:50 }} dpr={[1,2]}>
          <Scene
            onPick={handlePick}
            worldRef={worldRef}
            planeRef={planeRef}
            planeBankRef={planeBankRef}
            plane={plane}
          />
          <FlightController
            worldRef={worldRef}
            planeBankRef={planeBankRef}
            setPlane={setPlane}
          />
        </Canvas>
      </KeyboardControls>

      <HelpPopup open={helpOpen} setOpen={setHelpOpen} />

      <SlidePanel
        open={!!selection}
        onClose={()=>setSelection(null)}
        selection={selection}
        weather={weather}
        loading={loading}
        error={error}
      />

      <style>{`html, body, #root { height:100%; margin:0 } canvas{outline:none}`}</style>
    </div>
  )
}
