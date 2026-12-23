'use client'

import { useEffect, useState, useRef, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Database } from '@/types/database.types'
import Link from 'next/link'
import { calculateProdePoints } from '@/lib/utils'

type Competition = 'liga' | 'futsal'

type Team = Database['public']['Tables']['teams']['Row'] & {
  competition?: Competition
  zone_code?: string | null
}

type Match = Database['public']['Tables']['matches']['Row'] & {
  competition?: Competition
  zone_code?: string | null
  stage_type?: string | null
  home_seed?: string | null
  away_seed?: string | null
}

type Prediction = Database['public']['Tables']['predictions']['Row']

type MatchWithTeams = Match & {
  home_team: Team | null
  away_team: Team | null
}

type PredictionState = {
  id?: number
  home_goals: string
  away_goals: string
  updated_at?: string
}

const COMPETITIONS: { id: Competition; label: string }[] = [
  { id: 'liga', label: 'Liga' },
  { id: 'futsal', label: 'Futsal' },
]

export default function MiProdeView() {
  const [competition, setCompetition] = useState<Competition>('liga')
  const [matches, setMatches] = useState<MatchWithTeams[]>([])

  const [availableInstances, setAvailableInstances] = useState<(number | string)[]>([])
  const [currentInstance, setCurrentInstance] = useState<number | string>(1)

  const [selectedTeamId, setSelectedTeamId] = useState<number | null>(null)
  const [predictions, setPredictions] = useState<Record<number, PredictionState>>({})
  const [userId, setUserId] = useState<string | null>(null)

  const [loading, setLoading] = useState(true)
  const [isFadingOut, setIsFadingOut] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  const videoRef = useRef<HTMLVideoElement | null>(null)

  const getUnlockedPhases = useCallback((list: MatchWithTeams[], comp: Competition) => {
    const isComplete = (m: MatchWithTeams) =>
      m.status === 'finished' && m.home_goals !== null && m.away_goals !== null

    if (comp === 'futsal') {
      const grupos = list.filter((m) => m.fase >= 1 && m.fase <= 3)
      const repechaje = list.filter((m) => m.fase === 4)
      const cuartos = list.filter((m) => m.fase === 5)
      const semis = list.filter((m) => m.fase === 6)

      const gruposDone = grupos.length > 0 && grupos.every(isComplete)
      const repechajeDone = repechaje.length > 0 && repechaje.every(isComplete)
      const cuartosDone = cuartos.length > 0 && cuartos.every(isComplete)
      const semisDone = semis.length > 0 && semis.every(isComplete)

      return (fase: number) => {
        if (fase <= 3) return true
        if (fase === 4) return gruposDone
        if (fase === 5) return repechajeDone
        if (fase === 6) return cuartosDone
        if (fase >= 7) return semisDone
        return false
      }
    }

    const reg = list.filter((m) => m.fase >= 1 && m.fase <= 11)
    const cuar = list.filter((m) => m.fase === 12)
    const sem = list.filter((m) => m.fase === 13)
    const ter = list.filter((m) => m.fase === 14)

    const regDone = reg.length > 0 && reg.every(isComplete)
    const cuarDone = cuar.length > 0 && cuar.every(isComplete)
    const semDone = sem.length > 0 && sem.every(isComplete)
    const terDone = ter.length > 0 && ter.every(isComplete)

    return (fase: number) => {
      if (fase <= 11) return true
      if (fase === 12) return regDone
      if (fase === 13) return cuarDone
      if (fase === 14) return semDone
      if (fase >= 15) return terDone
      return false
    }
  }, [])

  useEffect(() => {
    let active = true

    async function loadData() {
      setLoading(true)
      setIsFadingOut(false)
      setError(null)
      setSuccessMsg(null)
      setSelectedTeamId(null)

      try {
        const supabase = createClient()

        const { data: authData, error: authError } = await supabase.auth.getUser()
        if (authError || !authData.user) {
          if (!active) return
          setError('Tenés que iniciar sesión para cargar tu prode.')
          setIsFadingOut(true)
          setTimeout(() => active && setLoading(false), 300)
          return
        }

        const currentUser = authData.user.id
        if (!active) return
        setUserId(currentUser)

        const { data: matchesData, error: matchesError } = await supabase
          .from('matches')
          .select(`*, home_team:teams!matches_home_team_id_fkey(*), away_team:teams!matches_away_team_id_fkey(*)`)
          .eq('competition', competition)
          .order('fase', { ascending: true })
          .order('kickoff', { ascending: true })

        if (matchesError) throw matchesError
        if (!active) return

        const fetchedMatches = (matchesData as MatchWithTeams[]) || []
        setMatches(fetchedMatches)

        const isPhaseUnlocked = getUnlockedPhases(fetchedMatches, competition)
        const maxRegularFase = competition === 'futsal' ? 3 : 11

        const fasesNumericas = Array.from(
          new Set(
            fetchedMatches
              .map((m) => m.fase)
              .filter((fase): fase is number => fase >= 1 && fase <= maxRegularFase && isPhaseUnlocked(fase))
          )
        ).sort((a, b) => a - b)

        const playoffsNombres: string[] = []
        fetchedMatches
          .filter((m) => !!m.round_name && m.fase > maxRegularFase)
          .forEach((match) => {
            if (isPhaseUnlocked(match.fase) && match.round_name && !playoffsNombres.includes(match.round_name)) {
              playoffsNombres.push(match.round_name)
            }
          })

        const instances = [...fasesNumericas, ...playoffsNombres]
        setAvailableInstances(instances)

        const activeMatch = fetchedMatches.find((m) => m.status === 'pending' && isPhaseUnlocked(m.fase))
        if (activeMatch) {
          setCurrentInstance(activeMatch.round_name || activeMatch.fase)
        } else if (instances.length > 0) {
          setCurrentInstance(instances[instances.length - 1])
        } else {
          setCurrentInstance(1)
        }

        const matchIds = fetchedMatches.map((m) => m.id)
        if (matchIds.length > 0) {
          const { data: predsData, error: predsError } = await supabase
            .from('predictions')
            .select('*')
            .eq('profile_id', currentUser)
            .in('match_id', matchIds) as { data: Prediction[] | null; error: any }

          if (predsError) throw predsError
          if (!active) return

          const predsMap: Record<number, PredictionState> = {}
          predsData?.forEach((p) => {
            if (p.match_id) {
              predsMap[p.match_id] = {
                id: p.id,
                home_goals: p.home_goals.toString(),
                away_goals: p.away_goals.toString(),
                updated_at: p.updated_at || p.created_at,
              }
            }
          })
          setPredictions(predsMap)
        } else {
          setPredictions({})
        }
      } catch (err) {
        console.error(err)
        if (active) setError('Error al cargar los datos.')
      } finally {
        if (active) {
          setIsFadingOut(true)
          setTimeout(() => active && setLoading(false), 300)
        }
      }
    }

    loadData()
    return () => {
      active = false
    }
  }, [competition, getUnlockedPhases])

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = 2.0
    }
  }, [loading])

  const handlePredictionChange = (matchId: number, team: 'home' | 'away', value: string) => {
    if (value !== '' && !/^\d+$/.test(value)) return

    setPredictions((prev) => ({
      ...prev,
      [matchId]: {
        ...prev[matchId],
        home_goals: team === 'home' ? value : prev[matchId]?.home_goals || '',
        away_goals: team === 'away' ? value : prev[matchId]?.away_goals || '',
      },
    }))

    if (successMsg) setSuccessMsg(null)
  }

  const handleSave = async () => {
    if (!userId) return
    setSaving(true)
    setError(null)
    setSuccessMsg(null)

    const supabase = createClient()
    const visibleMatchIds = new Set(matches.map((m) => m.id))

    const rowsToUpsert = Object.entries(predictions)
      .filter(([matchIdStr, pred]) => {
        const matchId = parseInt(matchIdStr, 10)
        return visibleMatchIds.has(matchId) && pred.home_goals !== '' && pred.away_goals !== ''
      })
      .map(([matchIdStr, pred]) => ({
        ...(pred.id ? { id: pred.id } : {}),
        match_id: parseInt(matchIdStr, 10),
        profile_id: userId,
        home_goals: parseInt(pred.home_goals, 10),
        away_goals: parseInt(pred.away_goals, 10),
      }))

    try {
      if (rowsToUpsert.length > 0) {
        const { data, error: saveError } = await supabase
          .from('predictions')
          .upsert(rowsToUpsert as any, { onConflict: 'profile_id,match_id' })
          .select()

        if (saveError) throw saveError

        if (data) {
          const now = new Date().toISOString()
          setPredictions((prev) => {
            const next = { ...prev }
            data.forEach((p: any) => {
              if (p.match_id) {
                next[p.match_id] = {
                  id: p.id,
                  home_goals: p.home_goals.toString(),
                  away_goals: p.away_goals.toString(),
                  updated_at: now,
                }
              }
            })
            return next
          })
        }
      }

      setSuccessMsg('¡Pronósticos guardados correctamente!')
    } catch (err) {
      console.error(err)
      setError('Hubo un error al guardar tus pronósticos.')
    } finally {
      setSaving(false)
    }
  }

  const handlePrevInstance = () => {
    const idx = availableInstances.indexOf(currentInstance)
    if (idx > 0) setCurrentInstance(availableInstances[idx - 1])
  }

  const handleNextInstance = () => {
    const idx = availableInstances.indexOf(currentInstance)
    if (idx < availableInstances.length - 1) setCurrentInstance(availableInstances[idx + 1])
  }

  if (loading) {
    return (
      <div
        className={`w-full min-h-screen flex items-center justify-center transition-opacity duration-500 ease-in-out ${
          isFadingOut ? 'opacity-0' : 'opacity-100'
        }`}
      >
        <video
          ref={videoRef}
          autoPlay
          loop
          muted
          playsInline
          className="hidden md:block w-48 h-48 md:w-78 md:h-78 object-contain opacity-20 -mt-[200px]"
        >
          <source src="/assets/loader2.mov" type='video/mp4; codecs="hvc1"' />
          <source src="/assets/loader2.webm" type="video/webm" />
        </video>
      </div>
    )
  }

  if (error && !userId) {
    return (
      <div className="w-full min-h-[70vh] flex flex-col items-center justify-center p-4 text-center">
        <h2 className="text-2xl font-bold text-gray-800 mb-4">{error}</h2>
        <Link
          href="/login"
          className="bg-[#043AB7] text-white px-6 py-3 font-bold uppercase tracking-wider hover:bg-opacity-90 transition-all"
        >
          Ir a Iniciar Sesión
        </Link>
      </div>
    )
  }

  const isPhaseUnlocked = getUnlockedPhases(matches, competition)

  const matchesToShow = selectedTeamId
    ? matches.filter(
        (m) =>
          (m.home_team?.id === selectedTeamId || m.away_team?.id === selectedTeamId) &&
          isPhaseUnlocked(m.fase)
      )
    : matches.filter((m) =>
        typeof currentInstance === 'number' ? m.fase === currentInstance : m.round_name === currentInstance
      )

  return (
    <div className="relative w-full min-h-screen pb-20">
      <style>{`
        @keyframes fadeUp {
          from { opacity: 0; transform: translateY(20px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .animate-fade-up {
          animation: fadeUp 0.5s cubic-bezier(0.2, 0.8, 0.2, 1) forwards;
          opacity: 0;
        }
        input[type=number]::-webkit-inner-spin-button,
        input[type=number]::-webkit-outer-spin-button {
          -webkit-appearance: none;
          margin: 0;
        }
        input[type=number] {
          -moz-appearance: textfield;
        }
      `}</style>

      <div className="relative z-10 w-full max-w-4xl mx-auto px-4 py-8 md:py-10">
        {/* Selector de competencia */}
        <div className="flex items-center justify-center gap-2 mb-6 animate-fade-up" style={{ animationDelay: '50ms' }}>
          <div className="inline-flex p-1 rounded-full bg-white/60 backdrop-blur-sm border border-white shadow-xs">
            {COMPETITIONS.map((item) => {
              const activeTab = competition === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setCompetition(item.id)}
                  className={`px-5 py-2 rounded-full text-xs md:text-sm font-black uppercase tracking-wider cursor-pointer transition-all ${
                    activeTab
                      ? 'bg-linear-to-l from-[#2980FF] to-[#043AB7] text-white shadow-xs'
                      : 'text-[#1e1e1e] hover:bg-white/70'
                  }`}
                >
                  {item.label}
                </button>
              )
            })}
          </div>
        </div>

        <div className="flex justify-between items-center w-full animate-fade-up mb-8" style={{ animationDelay: '100ms' }}>
          <h1 className="text-2xl md:text-5xl font-black tracking-tight text-[#1e1e1e]">
            Mi Prode · {competition === 'liga' ? 'Liga' : 'Futsal'}
          </h1>

          <button
            onClick={handleSave}
            disabled={saving}
            className={`border border-white text-white bg-linear-to-l from-[#2980FF] to-[#043AB7] rounded-full py-2 px-4 md:py-3 md:px-6 font-medium uppercase tracking-widest text-xs md:text-sm cursor-pointer transition-all ${
              saving ? 'opacity-50 cursor-not-allowed' : 'hover:bg-[#1e1e1e] hover:-translate-y-0.5'
            }`}
          >
            {saving ? 'Guardando...' : 'Guardar Pronósticos'}
          </button>
        </div>

        {error && (
          <div className="mb-6 p-4 bg-red-100 border border-red-400 text-red-700 text-center font-semibold animate-fade-up">
            {error}
          </div>
        )}
        {successMsg && (
          <div className="mb-6 p-4 bg-green-100 border border-green-400 text-green-700 text-center font-semibold animate-fade-up">
            {successMsg}
          </div>
        )}

        {!selectedTeamId && availableInstances.length > 0 && (
          <div className="animate-fade-up flex justify-center items-center gap-4 md:gap-8 mb-8" style={{ animationDelay: '200ms' }}>
            <button
              onClick={handlePrevInstance}
              disabled={currentInstance === availableInstances[0]}
              className="px-4 py-2 md:px-6 md:py-3 text-sm md:text-base text-[#1e1e1e] font-bold tracking-wide hover:opacity-70 cursor-pointer disabled:opacity-20 disabled:cursor-not-allowed transition-all duration-300"
            >
              Anterior
            </button>

            <span className="font-black text-lg md:text-2xl text-[#1e1e1e] min-w-[140px] text-center border-b-2 border-[#1e1e1e] pb-1 uppercase tracking-wider">
              {typeof currentInstance === 'number' ? `Fecha ${currentInstance}` : currentInstance}
            </span>

            <button
              onClick={handleNextInstance}
              disabled={currentInstance === availableInstances[availableInstances.length - 1]}
              className="px-4 py-2 md:px-6 md:py-3 text-sm md:text-base text-[#1e1e1e] font-bold tracking-wide hover:opacity-70 cursor-pointer disabled:opacity-20 disabled:cursor-not-allowed transition-all duration-300"
            >
              Siguiente
            </button>
          </div>
        )}

        <div className="flex flex-col gap-4 mb-8">
          {matchesToShow.length === 0 ? (
            <p className="text-center text-gray-500 font-medium py-10 animate-fade-up" style={{ animationDelay: '300ms' }}>
              {competition === 'futsal'
                ? 'Todavía no hay partidos de futsal cargados para esta instancia.'
                : 'No hay partidos cargados para mostrar.'}
            </p>
          ) : (
            matchesToShow.map((match, idx) => {
              const isLocked = new Date(match.kickoff) <= new Date()
              const pred = predictions[match.id] || { home_goals: '', away_goals: '' }

              let earnedPoints = null
              if (match.status === 'finished' && match.home_goals !== null && match.away_goals !== null && pred.id) {
                earnedPoints = calculateProdePoints(
                  parseInt(pred.home_goals, 10),
                  parseInt(pred.away_goals, 10),
                  match.home_goals,
                  match.away_goals
                )
              }

              return (
                <PredictionCard
                  key={match.id}
                  match={match}
                  prediction={pred}
                  isLocked={isLocked}
                  earnedPoints={earnedPoints}
                  onChange={(team, value) => handlePredictionChange(match.id, team, value)}
                  delay={300 + idx * 100}
                />
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
