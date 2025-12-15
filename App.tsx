import React, { useState, useEffect, useRef, useMemo, Suspense } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Text, OrbitControls, Trail, Float, Environment, Html, Stars } from '@react-three/drei';
import * as THREE from 'three';
import { v4 as uuidv4 } from 'uuid';

// Fix for IntrinsicElements errors
declare global {
  namespace JSX {
    interface IntrinsicElements {
      group: any; mesh: any; cylinderGeometry: any; meshStandardMaterial: any; boxGeometry: any; planeGeometry: any; meshBasicMaterial: any; sphereGeometry: any; torusGeometry: any; tubeGeometry: any; ambientLight: any; directionalLight: any; spotLight: any; pointLight: any; color: any; fog: any;
      div: any; span: any; h1: any; h2: any; h3: any; p: any; button: any; input: any;
    }
  }
}

// --- CONSTANTS ---
const GRAVITY = 0.015;
const FRICTION = 0.98;
const ACCELERATION = 0.015; // Responsive acceleration
const MAX_SPEED = 0.7; // Fast gameplay
const TURN_SPEED = 0.4; // Quick lane changing
const OFF_ROAD_DRAG = 0.92; 
const TRACK_WIDTH = 12; 
const SAFE_ZONE = 9; 
const WALL_LIMIT = 10.5;

// --- AUDIO SYNTHESIZER (Pure JS Audio) ---
class AudioManager {
  ctx: AudioContext | null = null;
  masterGain: GainNode | null = null;
  engineOsc: OscillatorNode | null = null;
  engineGain: GainNode | null = null;

  init() {
    if (this.ctx) {
        if (this.ctx.state === 'suspended') this.ctx.resume();
        return;
    }
    this.ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.3; 
    this.masterGain.connect(this.ctx.destination);
  }

  startEngine() {
    if (!this.ctx) this.init();
    if (this.engineOsc) return;
    if (!this.ctx) return;

    this.engineOsc = this.ctx.createOscillator();
    this.engineGain = this.ctx.createGain();
    
    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 50; 
    this.engineGain.gain.value = 0;

    this.engineOsc.connect(this.engineGain);
    this.engineGain.connect(this.masterGain!);
    this.engineOsc.start();
  }

  updateEngine(speedRatio: number) {
    if (this.engineOsc && this.engineGain && this.ctx) {
      const targetFreq = 60 + (speedRatio * 150);
      this.engineOsc.frequency.setTargetAtTime(targetFreq, this.ctx.currentTime, 0.1);
      
      const jitter = Math.random() * 0.05;
      this.engineGain.gain.setTargetAtTime(0.1 + (speedRatio * 0.2) + jitter, this.ctx.currentTime, 0.1);
    }
  }

  playCoin() {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1200, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(2000, this.ctx.currentTime + 0.1);
    gain.gain.setValueAtTime(0.5, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, this.ctx.currentTime + 0.5);
    osc.connect(gain);
    gain.connect(this.masterGain!);
    osc.start();
    osc.stop(this.ctx.currentTime + 0.5);
  }

  playBeep(pitch: number) {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(pitch, this.ctx.currentTime);
    gain.gain.setValueAtTime(0.3, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, this.ctx.currentTime + 0.3);
    osc.connect(gain);
    gain.connect(this.masterGain!);
    osc.start();
    osc.stop(this.ctx.currentTime + 0.3);
  }

  stop() {
    if (this.engineOsc) {
        this.engineOsc.stop();
        this.engineOsc = null;
    }
  }
}

const audioManager = new AudioManager();


// --- TYPES ---
type GameState = 'MENU' | 'SHOP' | 'RACE' | 'RESULTS';

interface PlayerData {
  coins: number;
  bodyColor: string;
  number: string;
  accessory: 'NONE' | 'HAT' | 'GLASSES';
  inventory: string[];
}

// --- TRACKS (Mathematical Splines) ---
const SCALE = 3.5; 
const TRACKS = [
  {
    id: 0,
    name: "SPRING VALLEY",
    difficulty: "EASY",
    laps: 3, 
    waypoints: [
      [0, 0], [40, 0], [70, 20], [50, 60], [0, 80], [-50, 60], [-70, 20], [-40, 0]
    ].map(p => [p[0]*SCALE, p[1]*SCALE]),
    theme: 'park',
    coins: [0.1, 0.2, 0.35, 0.5, 0.65, 0.8, 0.9] 
  },
  {
    id: 1,
    name: "TWISTY CANYON",
    difficulty: "MEDIUM",
    laps: 3, 
    waypoints: [
      [0, 0], [30, -10], [60, 20], [20, 50], [60, 90], [0, 110], [-60, 90], [-20, 50], [-60, 20], [-30, -10]
    ].map(p => [p[0]*SCALE, p[1]*SCALE]),
    theme: 'sunset',
    coins: [0.05, 0.15, 0.25, 0.45, 0.55, 0.75, 0.85]
  },
  {
    id: 2,
    name: "NEON SKYWAY",
    difficulty: "HARD",
    laps: 3,
    waypoints: [
       [0,0], [50, 10], [10, 40], [70, 70], [0, 100], [-70, 70], [-10, 40], [-50, 10]
    ].map(p => [p[0]*SCALE, p[1]*SCALE]),
    theme: 'night',
    coins: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]
  },
  {
    id: 3,
    name: "MAGMA PEAK",
    difficulty: "EXPERT",
    laps: 4,
    waypoints: [
        [0,0], [20, 20], [50, 0], [80, 40], [40, 80], [0, 60], [-40, 80], [-80, 40], [-50, 0], [-20, 20]
    ].map(p => [p[0]*SCALE, p[1]*SCALE]),
    theme: 'volcano',
    coins: [0.12, 0.24, 0.36, 0.48, 0.6, 0.72, 0.84]
  },
  {
    id: 4,
    name: "ARCTIC DRIFT",
    difficulty: "EXPERT",
    laps: 3,
    waypoints: [
        [0,0], [60, 10], [90, 60], [30, 100], [-30, 100], [-90, 60], [-60, 10], [0, 30]
    ].map(p => [p[0]*SCALE, p[1]*SCALE]),
    theme: 'ice',
    coins: [0.05, 0.15, 0.35, 0.55, 0.75, 0.95]
  },
  {
    id: 5,
    name: "VOID CIRCUIT",
    difficulty: "MASTER",
    laps: 5,
    waypoints: [
        [0,0], [40, -20], [80, 0], [100, 50], [50, 80], [0, 50], [-50, 80], [-100, 50], [-80, 0], [-40, -20]
    ].map(p => [p[0]*SCALE, p[1]*SCALE]),
    theme: 'void',
    coins: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]
  }
];

const getTrackCurve = (waypoints: number[][]) => {
  const points = waypoints.map(p => new THREE.Vector3(p[0], 0, p[1]));
  return new THREE.CatmullRomCurve3(points, true);
};

const getThemeColors = (theme: string) => {
    switch(theme) {
        case 'night': return { bg: '#0f172a', fog: '#0f172a', ground: '#1e293b', stars: true };
        case 'sunset': return { bg: '#451a03', fog: '#fb923c', ground: '#78350f', stars: false };
        case 'volcano': return { bg: '#2f0f0f', fog: '#7f1d1d', ground: '#450a0a', stars: false };
        case 'ice': return { bg: '#eff6ff', fog: '#bfdbfe', ground: '#dbeafe', stars: false };
        case 'void': return { bg: '#020617', fog: '#2e1065', ground: '#000000', stars: true };
        default: return { bg: '#87CEEB', fog: '#87CEEB', ground: '#4ade80', stars: false };
    }
};

// --- PROCEDURAL TEXTURES (Generated by JS) ---
const useCoinTexture = () => {
  return useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const g = ctx.createRadialGradient(256,256,0,256,256,256);
      g.addColorStop(0, '#FCD34D'); 
      g.addColorStop(1, '#B45309'); 
      ctx.fillStyle = g;
      ctx.fillRect(0,0,512,512);

      ctx.beginPath();
      ctx.arc(256, 256, 230, 0, Math.PI * 2);
      ctx.strokeStyle = '#92400E';
      ctx.lineWidth = 15;
      ctx.stroke();

      ctx.globalCompositeOperation = 'multiply';
      for(let i=0; i<50; i++) {
        ctx.beginPath();
        const x = Math.random() * 512;
        const y = Math.random() * 512;
        ctx.moveTo(x, y);
        ctx.lineTo(x + (Math.random()-0.5)*100, y + (Math.random()-0.5)*100);
        ctx.strokeStyle = 'rgba(0,0,0,0.1)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.globalCompositeOperation = 'source-over';

      ctx.font = 'bold 80px "Courier New", monospace';
      ctx.fillStyle = '#78350F';
      ctx.textAlign = 'center';
      ctx.shadowColor = 'rgba(255,255,255,0.4)';
      ctx.shadowBlur = 2;
      ctx.shadowOffsetY = 2;
      ctx.save();
      ctx.translate(256, 420);
      ctx.fillText('str1ng', 0, 0);
      ctx.restore();

      ctx.beginPath();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 25;
      ctx.strokeStyle = '#78350F';
      
      const startY = 120;
      const height = 240;
      const width = 100;
      const steps = 6;
      
      ctx.moveTo(256, startY);
      for(let i=0; i<=steps; i++) {
         const x = 256 + (i % 2 === 0 ? width/2 : -width/2);
         const y = startY + (i * (height/steps));
         ctx.lineTo(x, y);
      }
      
      ctx.shadowColor = 'rgba(255,255,255,0.5)';
      ctx.shadowOffsetX = -2;
      ctx.shadowOffsetY = -2;
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = 16;
    return tex;
  }, []);
};

// --- COMPONENTS ---

const Coin = ({ position, visible }: { position: THREE.Vector3, visible: boolean }) => {
    const ref = useRef<THREE.Group>(null);
    const tex = useCoinTexture();
    
    useFrame((state) => {
        if(ref.current) {
            ref.current.rotation.y += 0.05;
            ref.current.position.y = 2 + Math.sin(state.clock.elapsedTime * 3) * 0.5;
        }
    });

    if (!visible) return null;

    const materials = [
        new THREE.MeshStandardMaterial({ color: "#B45309", metalness: 1, roughness: 0.2 }),
        new THREE.MeshStandardMaterial({ map: tex, color: "#FFFFFF", metalness: 0.8, roughness: 0.2 }),
        new THREE.MeshStandardMaterial({ map: tex, color: "#FFFFFF", metalness: 0.8, roughness: 0.2 }),
    ];

    return (
        <group ref={ref} position={position}>
            <mesh rotation={[Math.PI/2, 0, 0]} material={materials}>
                <cylinderGeometry args={[2, 2, 0.5, 32]} />
            </mesh>
        </group>
    );
};

const Character = ({ 
  color, 
  number, 
  accessory, 
  speed, 
  steering,
  isPlayer,
  angleOffset = 0
}: { 
  color: string, 
  number: string, 
  accessory: string,
  speed: number,
  steering: number,
  isPlayer: boolean,
  angleOffset?: number
}) => {
  const springRef = useRef<THREE.Group>(null);
  const groupRef = useRef<THREE.Group>(null);
  
  useFrame((state, delta) => {
    if (springRef.current) {
      const targetLeanBack = speed * 0.5; 
      let targetLeanSide = 0;
      if (isPlayer) {
          targetLeanSide = -steering * 0.4;
      } else {
          targetLeanSide = -angleOffset * 2; 
      }

      springRef.current.rotation.x = THREE.MathUtils.lerp(springRef.current.rotation.x, -targetLeanBack, delta * 5);
      springRef.current.rotation.z = THREE.MathUtils.lerp(springRef.current.rotation.z, targetLeanSide, delta * 8);
      if (Math.abs(speed) > 0.01) {
          springRef.current.rotation.x += Math.sin(state.clock.elapsedTime * 25) * 0.05 * speed;
      }
    }
    
    if(groupRef.current && isPlayer) {
         const targetY = -steering * 0.3; 
         groupRef.current.rotation.y = THREE.MathUtils.lerp(groupRef.current.rotation.y, targetY, delta * 10);
    }
  });

  const springCurve = useMemo(() => {
      const points = [];
      for (let i = 0; i <= 20; i++) {
          const t = i / 20;
          const angle = t * Math.PI * 8; 
          const radius = 0.3;
          const height = t * 1.5;
          points.push(new THREE.Vector3(Math.cos(angle) * radius, height, Math.sin(angle) * radius));
      }
      return new THREE.CatmullRomCurve3(points);
  }, []);

  return (
    <group ref={groupRef}>
      {/* Base */}
      <mesh position={[0, 0.2, 0]} castShadow>
        <cylinderGeometry args={[0.8, 0.8, 0.4, 32]} />
        <meshStandardMaterial color="#8B4513" roughness={0.8} />
      </mesh>

      {/* Wheels */}
      <Wheel x={0.8} z={0.7} spin={speed} />
      <Wheel x={-0.8} z={0.7} spin={speed} />
      <Wheel x={0.8} z={-0.7} spin={speed} />
      <Wheel x={-0.8} z={-0.7} spin={speed} />

      {/* Spring & Body */}
      <group position={[0, 0.4, 0]} ref={springRef}>
        <mesh>
            <tubeGeometry args={[springCurve, 64, 0.08, 8, false]} />
            <meshStandardMaterial color="#555" metalness={0.6} />
        </mesh>

        <group position={[0, 1.6, 0]}>
             <mesh castShadow>
                 <sphereGeometry args={[0.7, 32, 32]} />
                 <meshStandardMaterial color={color} metalness={0.1} roughness={0.3} />
             </mesh>
             
             {/* Number Plate */}
             <group position={[0, 0.5, -0.5]} rotation={[0, Math.PI, 0]}>
                 <mesh>
                     <boxGeometry args={[0.8, 0.5, 0.1]} />
                     <meshStandardMaterial color="white" />
                 </mesh>
                 <Text position={[0, 0, 0.06]} fontSize={0.35} color="black" anchorX="center" anchorY="middle">
                     {number}
                 </Text>
             </group>

             {/* Face */}
             <mesh position={[0, 0.5, 0]}>
                 <sphereGeometry args={[0.45, 32, 32]} />
                 <meshStandardMaterial color={color} />
             </mesh>
             <group position={[0, 0.6, 0.35]}>
                 <mesh position={[0.18, 0, 0]}>
                     <sphereGeometry args={[0.18, 32, 32]} />
                     <meshStandardMaterial color="white" />
                 </mesh>
                 <mesh position={[0.18, 0, 0.15]}>
                     <sphereGeometry args={[0.06, 32, 32]} />
                     <meshBasicMaterial color="black" />
                 </mesh>
                 <mesh position={[-0.18, 0, 0]}>
                     <sphereGeometry args={[0.18, 32, 32]} />
                     <meshStandardMaterial color="white" />
                 </mesh>
                 <mesh position={[-0.18, 0, 0.15]}>
                     <sphereGeometry args={[0.06, 32, 32]} />
                     <meshBasicMaterial color="black" />
                 </mesh>
             </group>

             {/* Hat/Glasses */}
             {accessory === 'HAT' && (
                 <group position={[0, 1.0, 0]} rotation={[-0.2, 0, 0]}>
                     <mesh castShadow>
                         <cylinderGeometry args={[0.4, 0.6, 0.5]} />
                         <meshStandardMaterial color="#222" />
                     </mesh>
                     <mesh position={[0, -0.25, 0]}>
                         <cylinderGeometry args={[0.8, 0.8, 0.05]} />
                         <meshStandardMaterial color="#222" />
                     </mesh>
                 </group>
             )}
             {accessory === 'GLASSES' && (
                 <group position={[0, 0.6, 0.55]}>
                     <mesh>
                         <boxGeometry args={[0.8, 0.2, 0.05]} />
                         <meshStandardMaterial color="#111" />
                     </mesh>
                 </group>
             )}
        </group>
      </group>

      {/* Trail */}
      {isPlayer && speed > 0.2 && (
          <Trail width={2} length={6} color={color} attenuation={(t) => t * t}>
              <mesh position={[0, 0.5, -0.8]} />
          </Trail>
      )}
    </group>
  );
};

const Wheel = ({ x, z, spin }: { x: number, z: number, spin: number }) => {
    const ref = useRef<THREE.Mesh>(null);
    useFrame(() => {
        if(ref.current) ref.current.rotation.x += spin * 0.8;
    });
    return (
        <mesh ref={ref} position={[x, 0.35, z]} rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.35, 0.35, 0.4, 16]} />
            <meshStandardMaterial color="#111" />
            <mesh position={[0, 0.21, 0]}>
                <cylinderGeometry args={[0.15, 0.15, 0.05, 8]} />
                <meshStandardMaterial color="#888" />
            </mesh>
        </mesh>
    );
};

const TrackMesh = ({ curve, theme }: { curve: THREE.CatmullRomCurve3, theme: string }) => {
  const geometry = useMemo(() => new THREE.TubeGeometry(curve, 200, TRACK_WIDTH, 12, true), [curve]);
  
  const barrierGeom = useMemo(() => {
      const points = curve.getPoints(200);
      const leftWall: THREE.Vector3[] = [];
      const rightWall: THREE.Vector3[] = [];
      points.forEach((p, i) => {
          const next = points[(i + 1) % points.length];
          const dir = new THREE.Vector3().subVectors(next, p).normalize();
          const side = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(TRACK_WIDTH + 1); 
          leftWall.push(new THREE.Vector3().addVectors(p, side));
          rightWall.push(new THREE.Vector3().subVectors(p, side));
      });
      return { left: new THREE.CatmullRomCurve3(leftWall, true), right: new THREE.CatmullRomCurve3(rightWall, true) };
  }, [curve]);

  const barrierColor = theme === 'volcano' ? '#7f1d1d' : theme === 'ice' ? '#3b82f6' : theme === 'void' ? '#a855f7' : '#ef4444';

  return (
    <group>
      <mesh geometry={geometry} receiveShadow position={[0, -0.5, 0]} scale={[1, 0.05, 1]}>
        <meshStandardMaterial color="#444" roughness={0.9} />
      </mesh>
      
      <mesh position={[0, 0.05, 0]} rotation={[-Math.PI/2, 0, 0]}>
          <planeGeometry args={[TRACK_WIDTH * 2, 8]} />
          <meshBasicMaterial color={theme === 'ice' ? '#e0f2fe' : '#fff'} /> 
      </mesh>
      <mesh position={[0, 0.06, 0]} rotation={[-Math.PI/2, 0, 0]}>
          <planeGeometry args={[TRACK_WIDTH * 2, 8]} />
          <meshBasicMaterial color="black" transparent opacity={0.5} wireframe />
      </mesh>

      <mesh position={[0, 0.2, 0]}>
         <tubeGeometry args={[barrierGeom.left, 200, 0.8, 8, true]} />
         <meshStandardMaterial color={barrierColor} />
      </mesh>
      <mesh position={[0, 0.2, 0]}>
         <tubeGeometry args={[barrierGeom.right, 200, 0.8, 8, true]} />
         <meshStandardMaterial color={barrierColor} />
      </mesh>
    </group>
  );
};

// --- GAME LOGIC ---

const Game = ({ 
  trackId, 
  playerData, 
  onFinish, 
  onExit,
  setPlayerData,
  isAutoPilot = false,
  hudRefs 
}: { 
  trackId: number, 
  playerData: PlayerData, 
  onFinish?: (rank: number) => void, 
  onExit?: () => void,
  setPlayerData?: any,
  isAutoPilot?: boolean,
  hudRefs?: any
}) => {
  const track = TRACKS[trackId];
  const curve = useMemo(() => getTrackCurve(track.waypoints), [track]);
  const themeColors = useMemo(() => getThemeColors(track.theme), [track.theme]);
  
  // Coin State
  const [activeCoins, setActiveCoins] = useState<number[]>([]);
  useEffect(() => {
      setActiveCoins(track.coins.map((_, i) => i));
  }, [trackId]);

  const gameStatusRef = useRef({ started: false, countdown: 3 });
  
  // Player State
  const playerRef = useRef({
    pos: 0,
    speed: 0,
    laneOffset: 0,
    input: { up: false, down: false, left: false, right: false },
    lap: 1,
    finished: false,
  });

  const opponentsRef = useRef<any[]>([]);
  
  useEffect(() => {
    if (!isAutoPilot && audioManager.ctx?.state === 'suspended') {
        audioManager.init();
    }

    // BUFFED AI INITIALIZATION
    opponentsRef.current = Array.from({ length: 3 }).map((_, i) => ({
      id: `ai-${i}`,
      pos: 0.01 * (i + 1), 
      speed: 0,
      laneOffset: (Math.random() - 0.5) * 5, 
      color: ['#3b82f6', '#ef4444', '#a855f7'][i], 
      number: Math.floor(Math.random() * 99).toString(),
      // Much faster base speed (player max is 0.7)
      baseSpeed: 0.58 + (Math.random() * 0.04), 
      lap: 1,
      finished: false
    }));
  }, [trackId, isAutoPilot]);

  useEffect(() => {
    if (isAutoPilot) {
        gameStatusRef.current.started = true;
        return;
    }

    const handleDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (['w', 'arrowup'].includes(k)) playerRef.current.input.up = true;
      if (['s', 'arrowdown'].includes(k)) playerRef.current.input.down = true;
      if (['a', 'arrowleft'].includes(k)) playerRef.current.input.left = true;
      if (['d', 'arrowright'].includes(k)) playerRef.current.input.right = true;
    };
    const handleUp = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (['w', 'arrowup'].includes(k)) playerRef.current.input.up = false;
      if (['s', 'arrowdown'].includes(k)) playerRef.current.input.down = false;
      if (['a', 'arrowleft'].includes(k)) playerRef.current.input.left = false;
      if (['d', 'arrowright'].includes(k)) playerRef.current.input.right = false;
    };
    window.addEventListener('keydown', handleDown);
    window.addEventListener('keyup', handleUp);
    return () => {
      window.removeEventListener('keydown', handleDown);
      window.removeEventListener('keyup', handleUp);
      audioManager.stop();
    };
  }, [isAutoPilot]);

  const [displayState, setDisplayState] = useState({
    playerPos: new THREE.Vector3(0,0,0),
    playerRot: 0,
    opponents: [] as any[],
  });

  // Countdown timer in Game component only updates refs or plays sounds
  useEffect(() => {
    if (isAutoPilot) return;
    let t = 3;
    gameStatusRef.current.countdown = 3;
    gameStatusRef.current.started = false;

    // Initial update
    if (hudRefs?.countdownRef?.current) hudRefs.countdownRef.current.innerText = t;

    const int = setInterval(() => {
        t--;
        gameStatusRef.current.countdown = t;
        if (hudRefs?.countdownRef?.current) {
             if (t > 0) hudRefs.countdownRef.current.innerText = t;
             else if (t === 0) hudRefs.countdownRef.current.innerText = "GO!";
             else hudRefs.countdownRef.current.innerText = "";
        }

        if (t > 0) audioManager.playBeep(440);
        
        if(t < 0) {
            audioManager.playBeep(880);
            gameStatusRef.current.started = true;
            audioManager.startEngine();
            clearInterval(int);
        }
    }, 1000);
    return () => clearInterval(int);
  }, [isAutoPilot]);

  useFrame((state) => {
    if (!isAutoPilot && !gameStatusRef.current.started) return;

    const delta = Math.min(state.clock.getDelta(), 0.1);
    const trackLen = curve.getLength();
    const p = playerRef.current;
    
    if (isAutoPilot) {
        p.speed = THREE.MathUtils.lerp(p.speed, MAX_SPEED * 0.6, 0.02);
        p.pos += (p.speed / trackLen);
        p.laneOffset = Math.sin(state.clock.elapsedTime * 0.5) * 5;
    } else {
        audioManager.updateEngine(p.speed / MAX_SPEED);

        // --- ARCADE PHYSICS V3 (Simple Rails) ---
        // 1. Acceleration
        if (p.input.up) p.speed = Math.min(p.speed + ACCELERATION, MAX_SPEED);
        else if (p.input.down) p.speed = Math.max(p.speed - ACCELERATION, -MAX_SPEED/3);
        else p.speed *= FRICTION;

        // 2. Direct Control (No Centrifugal Force)
        // You go where you steer.
        if (Math.abs(p.speed) > 0.01) {
            const speedFactor = (Math.abs(p.speed) / MAX_SPEED) + 0.4;
            if (p.input.left) p.laneOffset += TURN_SPEED * speedFactor;
            if (p.input.right) p.laneOffset -= TURN_SPEED * speedFactor;
        }

        p.pos += (p.speed / trackLen);

        // 3. Wall Collisions
        if (p.laneOffset > WALL_LIMIT) { 
            p.laneOffset = WALL_LIMIT; 
            p.speed *= 0.95; 
        } else if (p.laneOffset < -WALL_LIMIT) { 
            p.laneOffset = -WALL_LIMIT; 
            p.speed *= 0.95; 
        }

        const isOffRoad = Math.abs(p.laneOffset) > SAFE_ZONE;
        if (isOffRoad) p.speed *= OFF_ROAD_DRAG; 

        // 4. Update HUD via Refs (Outside Canvas)
        if (hudRefs) {
            if (hudRefs.speedRef?.current) hudRefs.speedRef.current.innerText = (p.speed * 200).toFixed(0);
            if (hudRefs.barRef?.current) hudRefs.barRef.current.style.height = `${(Math.abs(p.speed) / MAX_SPEED) * 100}%`;
            if (hudRefs.offroadRef?.current) hudRefs.offroadRef.current.style.display = isOffRoad ? 'block' : 'none';
        }

        // Coin Collection
        const playerTrackPos = p.pos % 1;
        track.coins.forEach((coinTrackPos, index) => {
             if (activeCoins.includes(index)) {
                 const dist = Math.abs(playerTrackPos - coinTrackPos);
                 if (dist < 0.005 && Math.abs(p.laneOffset) < 3.5) { 
                     setActiveCoins(prev => prev.filter(i => i !== index));
                     setPlayerData && setPlayerData((prev: any) => ({...prev, coins: prev.coins + 10}));
                     audioManager.playCoin();
                 }
             }
        });
    }
    
    if (p.pos >= 1) {
        p.pos -= 1;
        p.lap++;
        if (!isAutoPilot) setActiveCoins(track.coins.map((_, i) => i));

        if (!isAutoPilot && p.lap > track.laps && !p.finished) {
            p.finished = true;
            // Rank calculation local
            let rank = 1;
            opponentsRef.current.forEach(ai => {
                if ((ai.lap + ai.pos) > (p.lap + p.pos)) rank++;
            });
            onFinish && onFinish(rank);
        }
    }

    // Camera & Transform Logic
    const point = curve.getPointAt(p.pos % 1);
    const tangent = curve.getTangentAt(p.pos % 1).normalize();
    const up = new THREE.Vector3(0, 1, 0);
    const binormal = new THREE.Vector3().crossVectors(tangent, up).normalize();
    const finalPos = new THREE.Vector3().copy(point).add(binormal.multiplyScalar(p.laneOffset));
    
    const trackRot = Math.atan2(tangent.x, tangent.z) + Math.PI;
    
    if (!isAutoPilot) {
        const camPos = new THREE.Vector3().copy(finalPos).sub(tangent.multiplyScalar(12)).add(new THREE.Vector3(0, 6, 0));
        state.camera.position.lerp(camPos, 0.1);
        state.camera.lookAt(finalPos);
    } else {
        const camPos = new THREE.Vector3().copy(finalPos).add(new THREE.Vector3(20, 20, 20));
        state.camera.position.lerp(camPos, 0.05);
        state.camera.lookAt(finalPos);
    }

    // AI Logic (STRONGER)
    const opponentsRenderData = opponentsRef.current.map(ai => {
        if (ai.finished) return null;

        let targetSpeed = ai.baseSpeed;
        const playerProgress = p.lap + p.pos;
        const aiProgress = ai.lap + ai.pos;
        const diff = playerProgress - aiProgress;

        if (!isAutoPilot) {
            // Aggressive Rubber Banding
             if (diff > 0.1) targetSpeed *= 1.35; // Major boost if player far ahead
             else if (diff > 0.02) targetSpeed *= 1.15; // Minor boost if player slightly ahead
             else if (diff < -0.2) targetSpeed *= 0.85; // Slow down if way ahead of player
        }

        // Cap speed so they aren't impossible to beat, but very hard
        targetSpeed = Math.min(targetSpeed, MAX_SPEED * 1.05);

        ai.speed = THREE.MathUtils.lerp(ai.speed, targetSpeed, 0.02);
        ai.pos += (ai.speed / trackLen);

        if (ai.pos >= 1) {
            ai.pos -= 1;
            ai.lap++;
            if (ai.lap > track.laps) ai.finished = true;
        }

        ai.laneOffset += Math.sin(state.clock.elapsedTime * 1.5 + parseInt(ai.id.split('-')[1])) * 0.15;
        if(ai.laneOffset > WALL_LIMIT) ai.laneOffset = WALL_LIMIT;
        if(ai.laneOffset < -WALL_LIMIT) ai.laneOffset = -WALL_LIMIT;

        const aiPoint = curve.getPointAt(ai.pos % 1);
        const aiTan = curve.getTangentAt(ai.pos % 1).normalize();
        const aiBinorm = new THREE.Vector3().crossVectors(aiTan, up).normalize();
        const aiPos3D = new THREE.Vector3().copy(aiPoint).add(aiBinorm.multiplyScalar(ai.laneOffset));
        
        const aiRot = Math.atan2(aiTan.x, aiTan.z) + Math.PI;

        return {
            id: ai.id,
            color: ai.color,
            number: ai.number,
            pos: aiPos3D,
            rot: aiRot,
            lap: ai.lap,
            progress: ai.lap + ai.pos
        };
    });

    let rank = 1;
    opponentsRef.current.forEach(ai => {
        if ((ai.lap + ai.pos) > (p.lap + p.pos)) rank++;
    });

    // Update Rank HUD via Refs
    if(hudRefs) {
        if(hudRefs.rankRef?.current) hudRefs.rankRef.current.innerText = rank.toString();
        if(hudRefs.lapRef?.current) hudRefs.lapRef.current.innerText = Math.min(p.lap, track.laps).toString();
    }

    setDisplayState(prev => ({
        ...prev,
        playerPos: finalPos,
        playerRot: trackRot,
        opponents: opponentsRenderData.filter(Boolean)
    }));
  });

  return (
    <>
      <color attach="background" args={[themeColors.bg]} />
      <fog attach="fog" args={[themeColors.fog, 50, 300]} />
      <ambientLight intensity={track.theme === 'night' || track.theme === 'void' ? 0.4 : 0.8} />
      <directionalLight position={[100, 100, 50]} intensity={1.5} castShadow shadow-mapSize={[2048, 2048]} />
      {themeColors.stars ? <Stars radius={200} depth={50} count={5000} factor={4} saturation={0} fade speed={1} /> : <Environment preset={track.theme === 'sunset' ? "sunset" : "park"} />}
      
      {/* Ground */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -5, 0]} receiveShadow>
          <planeGeometry args={[2000, 2000]} />
          <meshStandardMaterial color={themeColors.ground} />
      </mesh>

      <TrackMesh curve={curve} theme={track.theme} />

      {!isAutoPilot && track.coins.map((pos, i) => {
          if (!activeCoins.includes(i)) return null;
          const pt = curve.getPointAt(pos);
          return <Coin key={i} position={pt} visible={true} />;
      })}

      <group position={displayState.playerPos} rotation={[0, displayState.playerRot, 0]}>
         <Character 
            color={playerData.bodyColor}
            number={playerData.number}
            accessory={playerData.accessory}
            speed={playerRef.current.speed}
            steering={playerRef.current.input.left ? -1 : playerRef.current.input.right ? 1 : 0}
            isPlayer={true}
         />
      </group>

      {displayState.opponents.map((ai: any) => (
          <group key={ai.id} position={ai.pos} rotation={[0, ai.rot, 0]}>
             <Character 
                color={ai.color}
                number={ai.number}
                accessory="NONE"
                speed={0.4} 
                steering={0}
                isPlayer={false}
             />
          </group>
      ))}
    </>
  );
};

// --- APP SHELL ---

export default function App() {
  const [gameState, setGameState] = useState<GameState>('MENU');
  const [selectedTrack, setSelectedTrack] = useState(0);
  const [lastRank, setLastRank] = useState(0);
  const [reward, setReward] = useState(0);
  const [showNumberInput, setShowNumberInput] = useState(false);
  const [tempNumber, setTempNumber] = useState('');

  // HUD Refs - Passed to Game, Updated via DOM
  const hudRefs = {
      speedRef: useRef<HTMLDivElement>(null),
      barRef: useRef<HTMLDivElement>(null),
      rankRef: useRef<HTMLSpanElement>(null),
      lapRef: useRef<HTMLSpanElement>(null),
      offroadRef: useRef<HTMLDivElement>(null),
      countdownRef: useRef<HTMLHeadingElement>(null),
  };

  const [playerData, setPlayerData] = useState<PlayerData>(() => {
      const saved = localStorage.getItem('str1ng_cart_save');
      try {
        const parsed = saved ? JSON.parse(saved) : null;
        if (parsed && typeof parsed === 'object') {
           return {
             coins: 0,
             bodyColor: '#22c55e',
             number: '01',
             accessory: 'NONE',
             inventory: [],
             ...parsed
           };
        }
      } catch (e) {
        console.error("Save file corrupted, resetting");
      }
      return {
          coins: 0,
          bodyColor: '#22c55e', 
          number: '01',
          accessory: 'NONE',
          inventory: []
      };
  });

  useEffect(() => {
      localStorage.setItem('str1ng_cart_save', JSON.stringify(playerData));
  }, [playerData]);

  const handleRaceFinish = (rank: number) => {
      audioManager.stop();
      let coins = 0;
      if (rank === 1) coins = 100;
      else coins = 100 - (rank - 1) * 10;
      
      setLastRank(rank);
      setReward(coins);
      setPlayerData(prev => ({...prev, coins: prev.coins + coins}));
      setGameState('RESULTS');
  };

  const buyItem = (type: 'bodyColor' | 'accessory', value: string, cost: number) => {
      if (playerData.coins >= cost) {
          if (type === 'bodyColor') {
              setPlayerData(prev => ({ ...prev, coins: prev.coins - cost, bodyColor: value }));
          } else {
               setPlayerData(prev => ({ ...prev, coins: prev.coins - cost, accessory: value as any, inventory: [...prev.inventory, value] }));
          }
      }
  };

  const confirmNumberChange = () => {
    if (tempNumber && tempNumber.length <= 2 && playerData.coins >= 40) {
        setPlayerData(prev => ({ ...prev, coins: prev.coins - 40, number: tempNumber }));
        setShowNumberInput(false);
        setTempNumber('');
    } else {
        alert("Invalid number or not enough coins (40c needed)");
    }
  };

  return (
    <div className="relative w-full h-full bg-[#1a0b2e] text-white overflow-hidden">
      {/* BACKGROUND SCENE FOR MENU */}
      {gameState !== 'RACE' ? (
          <div className="absolute inset-0 z-0">
             <Canvas camera={{ position: [20, 20, 20], fov: 45 }}>
                <Suspense fallback={null}>
                   <Game trackId={0} playerData={playerData} isAutoPilot={true} />
                </Suspense>
             </Canvas>
          </div>
      ) : null}

      {/* OVERLAY DARK SQUARE FOR MENU */}
      {gameState !== 'RACE' ? (
          <div className="absolute inset-0 flex items-center justify-center z-10 bg-black/60 backdrop-blur-sm">
              <div className="w-full max-w-5xl p-6 relative"></div>
          </div>
      ) : null}

      {/* MAIN UI LAYER - MENU & SHOPS */}
      <div className="absolute inset-0 z-20 flex flex-col items-center justify-center pointer-events-none">
         {gameState !== 'RACE' ? (
         <div className="pointer-events-auto w-full max-w-5xl p-10 glass-dark rounded-3xl shadow-2xl border-2 border-lime-500/20 relative">
            
            {showNumberInput && (
                <div className="absolute inset-0 z-50 bg-black/90 flex flex-col items-center justify-center rounded-3xl">
                    <h3 className="text-3xl font-bold mb-4 text-lime-400">ENTER NEW NUMBER</h3>
                    <input 
                        type="text" 
                        maxLength={2}
                        value={tempNumber}
                        onChange={(e) => setTempNumber(e.target.value.toUpperCase())}
                        className="bg-slate-800 text-white text-6xl font-black text-center w-32 h-32 rounded-xl border-4 border-lime-500 mb-6 uppercase focus:outline-none"
                    />
                    <div className="flex gap-4">
                        <button onClick={() => setShowNumberInput(false)} className="bg-red-500 hover:bg-red-600 px-6 py-2 rounded-lg font-bold">CANCEL</button>
                        <button onClick={confirmNumberChange} className="bg-lime-500 hover:bg-lime-600 text-black px-6 py-2 rounded-lg font-bold">BUY (40c)</button>
                    </div>
                </div>
            )}

            {gameState === 'MENU' ? (
                <div className="text-center">
                    <h1 className="text-9xl mb-2 text-transparent bg-clip-text bg-gradient-to-b from-lime-400 to-green-700 title-font drop-shadow-sm tracking-widest transform -rotate-3 filter drop-shadow-[0_5px_5px_rgba(0,0,0,0.5)]">
                        str1ng cart
                    </h1>
                    <p className="text-2xl text-lime-400 mb-10 font-bold tracking-[0.5em] uppercase border-b border-lime-800 pb-8 inline-block">Bounce & Race</p>
                    
                    <div className="grid grid-cols-2 gap-10">
                        {/* Track Select */}
                        <div className="bg-slate-900/60 p-6 rounded-2xl border border-slate-700 shadow-inner">
                            <h2 className="text-2xl font-bold mb-4 text-white title-font flex items-center gap-2">
                                <span className="text-lime-400">►</span> SELECT TRACK
                            </h2>
                            <div className="space-y-3 max-h-64 overflow-y-auto pr-2 custom-scrollbar">
                                {TRACKS.map((t, i) => (
                                    <button 
                                      key={t.id} 
                                      onClick={() => setSelectedTrack(i)}
                                      className={`w-full text-left p-4 rounded-xl transition-all border-l-8 relative overflow-hidden group ${selectedTrack === i ? 'bg-lime-900/50 border-lime-400' : 'bg-slate-800/50 border-slate-600 hover:bg-slate-800'}`}
                                    >
                                        <div className={`absolute inset-0 bg-lime-400/10 translate-x-[-100%] transition-transform duration-300 ${selectedTrack === i ? 'translate-x-0' : 'group-hover:translate-x-[-90%]'}`}></div>
                                        <div className="font-black text-xl text-white uppercase relative z-10">{t.name}</div>
                                        <div className="text-xs font-bold text-gray-400 uppercase relative z-10 flex justify-between mt-1">
                                            <span>{t.difficulty}</span>
                                            <span>{t.laps} Laps</span>
                                        </div>
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* Menu Buttons */}
                        <div className="flex flex-col gap-5 justify-center">
                            <button onClick={() => {
                                // Resume audio context on user interaction
                                if(audioManager.ctx?.state === 'suspended') audioManager.ctx.resume();
                                setGameState('RACE');
                            }} className="py-6 bg-gradient-to-r from-lime-500 to-green-600 rounded-2xl text-4xl font-black text-white shadow-[0_6px_0_#15803d] hover:translate-y-1 hover:shadow-[0_2px_0_#15803d] transition-all border-2 border-white/20 active:scale-95 uppercase tracking-wide">
                                START RACE
                            </button>
                            <button onClick={() => setGameState('SHOP')} className="py-4 bg-gradient-to-r from-purple-600 to-indigo-600 rounded-2xl text-2xl font-bold text-white hover:bg-purple-500 transition-all shadow-[0_4px_0_#4c1d95] hover:translate-y-0.5 hover:shadow-[0_2px_0_#4c1d95] border-2 border-white/10 uppercase tracking-wide">
                                GARAGE
                            </button>
                            <div className="mt-4 bg-black/40 py-3 rounded-full flex items-center justify-center gap-3 border border-white/10">
                                <div className="w-8 h-8 rounded-full bg-lime-400 flex items-center justify-center text-black font-bold shadow-lg">$</div>
                                <span className="text-3xl font-black text-white">{playerData.coins}</span> 
                            </div>
                        </div>
                    </div>
                </div>
            ) : null}

            {gameState === 'SHOP' ? (
                <div className="text-center">
                    <div className="flex justify-between items-center mb-6 pb-4 border-b border-gray-700">
                        <h2 className="text-5xl font-bold title-font text-white italic">GARAGE</h2>
                        <div className="text-lime-400 font-bold text-2xl flex items-center gap-2">
                             <span className="text-white text-lg font-normal">BALANCE:</span> {playerData.coins}
                        </div>
                    </div>
                    
                    <div className="grid grid-cols-2 gap-8 mb-8">
                        {/* Preview */}
                        <div className="h-80 bg-gradient-to-b from-slate-700 to-slate-900 rounded-2xl overflow-hidden relative border-4 border-slate-600 shadow-inner">
                            <Canvas shadows camera={{ position: [2, 2, 4], fov: 45 }}>
                                <ambientLight intensity={1} />
                                <spotLight position={[10, 10, 10]} angle={0.3} penumbra={1} castShadow />
                                <OrbitControls autoRotate enableZoom={false} />
                                <Float speed={2} rotationIntensity={0.2} floatIntensity={0.5}>
                                    <Character 
                                        color={playerData.bodyColor} 
                                        number={playerData.number} 
                                        accessory={playerData.accessory} 
                                        speed={0} 
                                        steering={0} 
                                        isPlayer={true} 
                                    />
                                </Float>
                            </Canvas>
                            <div className="absolute bottom-4 left-0 w-full text-center text-gray-400 text-xs font-mono uppercase tracking-widest">Preview Mode</div>
                        </div>
                        
                        {/* Items */}
                        <div className="space-y-6 h-80 overflow-y-auto pr-2 custom-scrollbar text-left">
                            <div className="bg-slate-800/50 p-4 rounded-xl">
                                <h3 className="text-sm text-gray-300 font-bold mb-3 uppercase tracking-wider border-b border-gray-700 pb-1">Paint Job</h3>
                                <div className="flex flex-wrap gap-3">
                                    {['#22c55e', '#ef4444', '#3b82f6', '#eab308', '#ec4899', '#ffffff', '#111111'].map(c => (
                                        <button 
                                            key={c} 
                                            onClick={() => playerData.bodyColor === c ? null : buyItem('bodyColor', c, 50)}
                                            className={`w-12 h-12 rounded-full border-4 shadow-lg transition-transform hover:scale-110 ${playerData.bodyColor === c ? 'border-white scale-110 ring-4 ring-lime-400/50' : 'border-gray-500 opacity-70 hover:opacity-100'}`} 
                                            style={{backgroundColor: c}}
                                        />
                                    ))}
                                    <div className="flex items-center ml-auto bg-black/30 px-3 rounded text-lime-400 font-bold text-sm">50c</div>
                                </div>
                            </div>

                            <div className="bg-slate-800/50 p-4 rounded-xl">
                                <h3 className="text-sm text-gray-300 font-bold mb-3 uppercase tracking-wider border-b border-gray-700 pb-1">Accessories</h3>
                                <div className="flex gap-3">
                                    <button 
                                        onClick={() => playerData.inventory.includes('HAT') ? setPlayerData(p => ({...p, accessory: 'HAT'})) : buyItem('accessory', 'HAT', 200)}
                                        className={`flex-1 py-3 rounded-lg font-bold border-2 transition-all ${playerData.accessory === 'HAT' ? 'bg-lime-500 border-lime-300 text-black shadow-[0_4px_0_#15803d]' : 'bg-gray-700 border-gray-600 hover:bg-gray-600'}`}
                                    >
                                        HAT {playerData.inventory.includes('HAT') ? '✓' : '200c'}
                                    </button>
                                    <button 
                                        onClick={() => playerData.inventory.includes('GLASSES') ? setPlayerData(p => ({...p, accessory: 'GLASSES'})) : buyItem('accessory', 'GLASSES', 150)}
                                        className={`flex-1 py-3 rounded-lg font-bold border-2 transition-all ${playerData.accessory === 'GLASSES' ? 'bg-lime-500 border-lime-300 text-black shadow-[0_4px_0_#15803d]' : 'bg-gray-700 border-gray-600 hover:bg-gray-600'}`}
                                    >
                                        SHADES {playerData.inventory.includes('GLASSES') ? '✓' : '150c'}
                                    </button>
                                    <button onClick={() => setPlayerData(p => ({...p, accessory: 'NONE'}))} className="px-4 py-2 rounded-lg border-2 border-gray-600 bg-gray-800 hover:bg-gray-700 text-gray-400">
                                        X
                                    </button>
                                </div>
                            </div>

                             <div className="bg-slate-800/50 p-4 rounded-xl">
                                <h3 className="text-sm text-gray-300 font-bold mb-3 uppercase tracking-wider border-b border-gray-700 pb-1">Customization</h3>
                                <button onClick={() => setShowNumberInput(true)} className="w-full bg-slate-700 hover:bg-slate-600 text-white py-3 px-4 rounded-lg border-2 border-slate-600 flex justify-between items-center group">
                                    <span className="font-bold group-hover:text-lime-200">CHANGE NUMBER</span>
                                    <span className="text-lime-400 font-black bg-black/30 px-2 rounded">40c</span>
                                </button>
                            </div>
                        </div>
                    </div>
                    
                    <button onClick={() => setGameState('MENU')} className="w-full py-4 bg-gray-700 font-black text-xl rounded-xl hover:bg-gray-600 text-white shadow-[0_4px_0_#374151] hover:translate-y-0.5 transition-all">
                        BACK TO MENU
                    </button>
                </div>
            ) : null}

            {gameState === 'RESULTS' ? (
                 <div className="text-center">
                    <h2 className="text-7xl font-black title-font mb-4 text-white drop-shadow-lg italic transform -skew-x-6">FINISH!</h2>
                    
                    <div className="bg-slate-900/50 p-8 rounded-3xl border-4 border-white/20 mb-8 backdrop-blur-md">
                        <div className="text-9xl mb-6 filter drop-shadow-xl animate-bounce">{lastRank === 1 ? '🥇' : lastRank === 2 ? '🥈' : lastRank === 3 ? '🥉' : '🥔'}</div>
                        <div className="text-4xl font-bold mb-2 text-gray-200 uppercase tracking-widest">RANK: <span className="text-white text-6xl">{lastRank}</span> / 4</div>
                        <div className="text-5xl text-lime-400 font-black mt-6 text-stroke">+{reward} COINS</div>
                    </div>

                    <button onClick={() => setGameState('MENU')} className="px-16 py-5 bg-green-600 text-white font-black rounded-2xl hover:bg-green-500 shadow-[0_6px_0_#14532d] hover:translate-y-1 border-2 border-green-400 text-2xl uppercase tracking-widest">
                        CONTINUE
                    </button>
                 </div>
            ) : null}
         </div>
         ) : null}
      </div>

      {/* RACE HUD (FIXED OVERLAY - NO LONGER INSIDE CANVAS) */}
      {gameState === 'RACE' ? (
        <div className="absolute inset-0 z-30 pointer-events-none p-8 flex flex-col justify-between select-none">
            {/* Countdown Overlay */}
             <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <h1 ref={hudRefs.countdownRef} className="text-9xl text-lime-400 font-black title-font animate-bounce drop-shadow-[0_0_10px_rgba(0,0,0,0.8)] stroke-black tracking-widest"></h1>
             </div>

            {/* Offroad Warning */}
            <div ref={hudRefs.offroadRef} style={{display: 'none'}} className="absolute top-1/4 left-0 w-full text-center">
                <h2 className="text-4xl text-red-500 font-black animate-pulse stroke-black">⚠ OFF ROAD ⚠</h2>
            </div>

            {/* Top Bar */}
            <div className="flex justify-between items-start">
                <div className="bg-slate-900/80 p-4 rounded-xl border-b-4 border-lime-400 transform -skew-x-6 backdrop-blur-md shadow-lg">
                    <div className="text-2xl text-white font-bold title-font">POS <span ref={hudRefs.rankRef} className="text-lime-400 text-4xl ml-2">4</span>/4</div>
                </div>
                
                <div className="bg-slate-900/80 px-6 py-2 rounded-full border border-slate-600 flex items-center gap-3 shadow-lg">
                    <div className="w-8 h-8 bg-lime-400 rounded-full flex items-center justify-center text-black font-black text-lg shadow-inner">$</div>
                    <span className="text-3xl font-bold text-white tracking-wider">{playerData.coins}</span>
                </div>

                <div className="bg-slate-900/80 p-4 rounded-xl border-b-4 border-green-500 transform skew-x-6 backdrop-blur-md shadow-lg">
                    <div className="text-2xl text-white font-bold title-font">LAP <span ref={hudRefs.lapRef} className="text-green-400 text-4xl ml-2">1</span>/{TRACKS[selectedTrack].laps}</div>
                </div>
            </div>

            {/* Bottom Bar (Speedometer) */}
            <div className="flex justify-end items-end">
                 <div className="bg-slate-900/80 w-64 h-32 rounded-t-full border-t-8 border-slate-700 relative overflow-hidden backdrop-blur-md flex items-end justify-center pb-4 shadow-2xl">
                     <div className="absolute bottom-0 left-0 w-full h-full opacity-30 bg-[repeating-linear-gradient(90deg,transparent,transparent_10px,#fff_10px,#fff_12px)]"></div>
                     {/* Direct DOM update for Speed */}
                     <div ref={hudRefs.speedRef} className="text-6xl font-black italic text-white z-10 tracking-tighter drop-shadow-md">0</div>
                     <div className="text-sm font-bold text-gray-400 absolute bottom-2">KM/H</div>
                     <div ref={hudRefs.barRef} className="absolute bottom-0 left-0 w-full bg-gradient-to-t from-green-500 via-lime-400 to-red-500 opacity-60 transition-none ease-out" style={{ height: `0%` }}></div>
                 </div>
            </div>
            
            <div className="absolute top-4 right-4 pointer-events-auto">
                <button onClick={() => { audioManager.stop(); setGameState('MENU'); }} className="bg-red-500 hover:bg-red-600 text-white font-black py-2 px-6 rounded-lg shadow-[0_4px_0_rgb(153,27,27)] active:shadow-[0_0px_0_rgb(153,27,27)] active:translate-y-1 transition-all uppercase tracking-wide">
                    EXIT
                </button>
            </div>
        </div>
      ) : null}

      {/* RACE CANVAS (Only active in RACE state) */}
      {gameState === 'RACE' ? (
        <div className="absolute inset-0 z-0 bg-sky-300">
             <Canvas shadows camera={{ position: [0, 5, 10], fov: 60 }}>
                <Suspense fallback={<Html center><div className="loader"></div></Html>}>
                    <Game 
                        trackId={selectedTrack} 
                        playerData={playerData} 
                        onFinish={handleRaceFinish} 
                        onExit={() => setGameState('MENU')} 
                        setPlayerData={setPlayerData}
                        hudRefs={hudRefs}
                    />
                </Suspense>
             </Canvas>
        </div>
      ) : null}
    </div>
  );
}