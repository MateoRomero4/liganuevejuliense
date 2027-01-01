'use client'

import { useEffect, useState, useRef, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import {
  type Competition,
  COMPETITION_CHANGE_EVENT,
  calculateProdePoints,
  getProdeCompetitions,
  getStoredCompetition,
  setStoredCompetition,
} from '@/lib/utils'

type UserStanding = {
  id: string
  display_name: string
  pts: number
  plenos: number
  aciertos: number
}

type TopStanding = UserStanding & { fase: number }

const COMPETITIONS: { id: Competition; label: string }[] = [
  { id: 'liga', label: 'Liga' },
  { id: 'futsal', label: 'Futsal' },
  { id: 'futsal_femenino', label: 'Futsal Fem.' },
]

export default function ProdeView() {
  const [competition, setCompetition] = useState<Competition>(() => getStoredCompetition('liga'))
  const [standings, setStandings] = useState<UserStanding[]>([])
  const [topCurrent, setTopCurrent] = useState<TopStanding[]>([])
  const [topPast, setTopPast] = useState<TopStanding[]>([])
  const [currentFaseNum, setCurrentFaseNum] = useState<number | null>(null)

  const [loading, setLoading] = useState(true)
  const [isFadingOut, setIsFadingOut] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [activeRow, setActiveRow] = useState(0)

  const handleSelectCompetition = (next: Competition) => {
    setCompetition(next)
    setStoredCompetition(next)
  }

  useEffect(() => {
    const syncCompetition = () => {
      setCompetition(getStoredCompetition('liga'))
    }
    window.addEventListener(COMPETITION_CHANGE_EVENT, syncCompetition)
    window.addEventListener('storage', syncCompetition)
    return () => {
      window.removeEventListener(COMPETITION_CHANGE_EVENT, syncCompetition)
      window.removeEventListener('storage', syncCompetition)
    }
  }, [])

  const loadData = useCallback(async (comp: Competition) => {
    setLoading(true)
    setIsFadingOut(false)

    try {
      const supabase = createClient()
      const minimumLoadTimePromise = new Promise((resolve) => setTimeout(resolve, 400))

      if (comp === 'liga') {
        const fetchRanking = supabase
          .from('ranking_prode')
          .select('*')
          .order('pts', { ascending: false })
          .order('plenos', { ascending: false })
          .order('display_name', { ascending: true })

        const { data: activeFaseDataRaw } = await supabase
          .from('matches')
          .select('fase')
          .eq('competition', 'liga')
          .not('home_goals', 'is', null)
          .order('fase', { ascending: false })
          .limit(1)

        const activeFaseData = activeFaseDataRaw as { fase: number }[] | null

        let currentFase = 1
        if (activeFaseData && activeFaseData.length > 0) {
          currentFase = activeFaseData[0].fase
        } else {
          const { data: firstFaseDataRaw } = await supabase
            .from('matches')
            .select('fase')
            .eq('competition', 'liga')
            .order('fase', { ascending: true })
            .limit(1)

          const firstFaseData = firstFaseDataRaw as { fase: number }[] | null
          if (firstFaseData && firstFaseData.length > 0) {
            currentFase = firstFaseData[0].fase
          }
        }

        setCurrentFaseNum(currentFase)
        const pastFase = currentFase - 1

        const fetchTopCurrent = supabase
          .from('ranking_por_fase')
          .select('*')
          .eq('fase', currentFase)
          .order('pts', { ascending: false })
          .order('plenos', { ascending: false })
          .limit(3)

        const fetchTopPast =
          pastFase > 0
            ? supabase
                .from('ranking_por_fase')
                .select('*')
                .eq('fase', pastFase)
                .order('pts', { ascending: false })
                .order('plenos', { ascending: false })
                .limit(3)
            : Promise.resolve({ data: [] as TopStanding[] })

        const [rankingRes, topCurrentRes, topPastRes] = await Promise.all([
          fetchRanking,
          fetchTopCurrent,
          fetchTopPast,
          minimumLoadTimePromise,
        ])

        if (rankingRes.error) throw rankingRes.error

        setStandings((rankingRes.data as UserStanding[]) || [])
        setTopCurrent((topCurrentRes.data as TopStanding[]) || [])
        setTopPast((topPastRes.data as TopStanding[]) || [])
      } else {
        // Futsal y Futsal Femenino unificados en el mismo prode
        const prodeComps = getProdeCompetitions(comp)
        const [matchesRes, profilesRes] = await Promise.all([
          supabase
            .from('matches')
            .select('id, fase, home_goals, away_goals, status, competition')
            .in('competition', prodeComps),
          supabase.from('profiles').select('id, display_name, email'),
          minimumLoadTimePromise,
        ])

        if (matchesRes.error) throw matchesRes.error
        if (profilesRes.error) throw profilesRes.error

        const futsalMatches = (matchesRes.data || []) as {
          id: number
          fase: number
          home_goals: number | null
          away_goals: number | null
          status: string
          competition: string
        }[]
        const matchMap = new Map(futsalMatches.map((m) => [m.id, m]))

        const finishedFases = futsalMatches
          .filter((m) => m.home_goals !== null && m.away_goals !== null)
          .map((m) => m.fase)
        const currentFase =
          finishedFases.length > 0
            ? Math.max(...finishedFases)
            : futsalMatches.length > 0
              ? Math.min(...futsalMatches.map((m) => m.fase))
              : 1
        setCurrentFaseNum(currentFase)

        const matchIds = futsalMatches.map((m) => m.id)
        let predsData: { profile_id: string | null; match_id: number | null; home_goals: number; away_goals: number }[] = []

        if (matchIds.length > 0) {
          const { data, error: predsError } = await supabase
            .from('predictions')
            .select('profile_id, match_id, home_goals, away_goals')
            .in('match_id', matchIds)
          if (predsError) throw predsError
          predsData = data || []
        }

        const profilesMap = new Map<string, string>()
        ;((profilesRes.data || []) as { id: string; display_name: string | null; email: string }[]).forEach((p) => {
          profilesMap.set(p.id, p.display_name || p.email || 'Participante')
        })

        const globalStats = new Map<string, UserStanding>()
        const faseStats = new Map<number, Map<string, TopStanding>>()

        const ensureGlobal = (uid: string): UserStanding => {
          if (!globalStats.has(uid)) {
            globalStats.set(uid, {
              id: uid,
              display_name: profilesMap.get(uid) || 'Participante',
              pts: 0,
              plenos: 0,
              aciertos: 0,
            })
          }
          return globalStats.get(uid)!
        }

        const ensureFase = (fase: number, uid: string): TopStanding => {
          if (!faseStats.has(fase)) faseStats.set(fase, new Map())
          const map = faseStats.get(fase)!
          if (!map.has(uid)) {
            map.set(uid, {
              id: uid,
              display_name: profilesMap.get(uid) || 'Participante',
              fase,
              pts: 0,
              plenos: 0,
              aciertos: 0,
            })
          }
          return map.get(uid)!
        }

        predsData.forEach((pred) => {
          if (!pred.profile_id || !pred.match_id) return
          const match = matchMap.get(pred.match_id)
          if (!match || match.home_goals === null || match.away_goals === null) return

          const pts = calculateProdePoints(pred.home_goals, pred.away_goals, match.home_goals, match.away_goals)
          const isPleno = pred.home_goals === match.home_goals && pred.away_goals === match.away_goals
          const isAcierto = pts > 0

          const g = ensureGlobal(pred.profile_id)
          g.pts += pts
          if (isPleno) g.plenos += 1
          if (isAcierto) g.aciertos += 1

          const f = ensureFase(match.fase, pred.profile_id)
          f.pts += pts
          if (isPleno) f.plenos += 1
          if (isAcierto) f.aciertos += 1
        })

        const sortUsers = <T extends UserStanding>(list: T[]) =>
          list.sort((a, b) => b.pts - a.pts || b.plenos - a.plenos || a.display_name.localeCompare(b.display_name))

        setStandings(sortUsers(Array.from(globalStats.values())))

        const currList = sortUsers(Array.from(faseStats.get(currentFase)?.values() || [])).slice(0, 3)
        const pastList =
          currentFase > 1
            ? sortUsers(Array.from(faseStats.get(currentFase - 1)?.values() || [])).slice(0, 3)
            : []

        setTopCurrent(currList)
        setTopPast(pastList)
      }
    } catch (err) {
      console.error('Error cargando datos del prode:', err)
    } finally {
      setIsFadingOut(true)
      setTimeout(() => setLoading(false), 400)
    }
  }, [])

  useEffect(() => {
    loadData(competition)
  }, [competition, loadData])

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = 2.0
    }
  }, [loading])

  useEffect(() => {
    if (standings.length > 0) {
      const interval = setInterval(() => {
        setActiveRow((prev) => (prev + 1) % standings.length)
      }, 1500)
      return () => clearInterval(interval)
    }
  }, [standings.length])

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

  const titleLabel = competition === 'liga' ? 'Liga' : 'Futsal (Masc. + Fem.)'

  return (
    <div className="relative w-full min-h-screen py-5 overflow-hidden">
      <style>{`
        @keyframes fadeUp {
          from { opacity: 0; transform: translateY(30px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .animate-fade-up {
          animation: fadeUp 0.6s cubic-bezier(0.2, 0.8, 0.2, 1) forwards;
          opacity: 0;
        }
      `}</style>

      <div className="relative z-10 w-full max-w-5xl mx-auto py-5">
        {/* Solapa Liga / Futsal / Futsal Femenino */}
        <div className="flex justify-center mb-6 animate-fade-up" style={{ animationDelay: '30ms' }}>
          <div className="inline-flex p-1 rounded-full bg-white/60 backdrop-blur-sm border border-white shadow-xs">
            {COMPETITIONS.map((item) => {
              const active = competition === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectCompetition(item.id)}
                  className={`px-4 md:px-5 py-2 rounded-full text-xs md:text-sm font-black uppercase tracking-wider cursor-pointer transition-all ${
                    active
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

        <div className="w-full max-w-3xl mx-auto space-y-12 px-2 md:px-0 flex flex-col">
          <div className="animate-fade-up mb-2 flex flex-col items-center justify-center" style={{ animationDelay: '100ms' }}>
            <h2 className="text-3xl md:text-5xl font-bold text-[#1e1e1e] tracking-tight text-center">
              Prode · {titleLabel}
            </h2>
          </div>

          {currentFaseNum !== null && (
            <Podium users={topCurrent} title="Top 3 de la Fecha" fase={currentFaseNum} delay="150ms" isCompact={false} />
          )}

          {currentFaseNum !== null && currentFaseNum > 1 && (
            <div className="pt-8">
              <Podium users={topPast} title="Top 3 de la Fecha Pasada" fase={currentFaseNum - 1} delay="400ms" isCompact={true} />
            </div>
          )}

          <div className="w-full">
            <h3 className="text-xl md:text-2xl font-bold text-[#1e1e1e] mb-4 text-center animate-fade-up" style={{ animationDelay: '180ms' }}>
              Ranking Global
            </h3>
            <div className="w-full border border-white overflow-hidden animate-fade-up shadow-xs bg-white/40 backdrop-blur-sm" style={{ animationDelay: '200ms' }}>
              <table className="w-full text-left border-collapse whitespace-nowrap">
                <thead>
                  <tr className="bg-linear-to-l from-[#2980FF] to-[#043AB7] text-white text-[10px] md:text-xs uppercase tracking-wider font-bold">
                    <th className="p-3 md:p-4 text-center border-b border-white drop-shadow-sm">POS</th>
                    <th className="p-3 md:p-4 border-b border-white drop-shadow-sm">Participante</th>
                    <th className="p-3 md:p-4 text-center border-b border-white drop-shadow-sm">PTS</th>
                    <th className="p-3 md:p-4 text-center border-b border-white text-gray-200 drop-shadow-sm">PLENOS</th>
                    <th className="p-3 md:p-4 text-center border-b border-white text-gray-200 drop-shadow-sm">ACIERTOS</th>
                  </tr>
                </thead>
                <tbody>
                  {standings.map((user, idx) => (
                    <tr
                      key={user.id}
                      className={`animate-fade-up border-b border-white transition-all duration-700 ease-in-out ${
                        idx % 2 !== 0 ? 'bg-gray-50/50' : 'bg-transparent'
                      } ${activeRow === idx ? 'bg-gray-300/10' : ''}`}
                      style={{ animationDelay: `${300 + idx * 100}ms` }}
                    >
                      <td className="p-3 md:p-4 text-center font-bold text-black/90 text-sm md:text-base">{idx + 1}</td>
                      <td className="p-3 md:p-4 font-semibold text-black/90 text-sm md:text-lg flex items-center gap-3">
                        <span className="truncate">{user.display_name}</span>
                      </td>
                      <td className="p-3 md:p-4 text-center font-bold text-gray-900 text-base md:text-lg">{user.pts}</td>
                      <td className="p-3 md:p-4 text-center text-black/90 font-medium text-sm md:text-base">{user.plenos}</td>
                      <td className="p-3 md:p-4 text-center text-black/90 font-medium text-sm md:text-base">{user.aciertos}</td>
                    </tr>
                  ))}
                  {standings.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-black/60 font-medium text-sm md:text-base">
                        No hay pronósticos registrados aún.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function Podium({
  users,
  title,
  fase,
  delay,
  isCompact = false,
}: {
  users: TopStanding[]
  title: string
  fase: number
  delay: string
  isCompact?: boolean
}) {
  if (!users || users.length === 0 || users[0].pts === 0) {
    return (
      <div className="w-full mb-4 animate-fade-up flex flex-col items-center" style={{ animationDelay: delay }}>
        <h3 className={`${isCompact ? 'text-lg md:text-xl' : 'text-xl md:text-2xl'} font-bold text-[#1e1e1e] mb-2`}>
          {title} (Fecha {fase})
        </h3>
        <p className="text-gray-500 font-medium text-xs md:text-sm">Aún no hay puntos registrados para esta fecha.</p>
      </div>
    )
  }

  return (
    <div className={`w-full ${isCompact ? 'mb-4' : 'mb-8'} animate-fade-up`} style={{ animationDelay: delay }}>
      <h3 className={`${isCompact ? 'text-lg md:text-xl mb-3' : 'text-xl md:text-2xl mb-4'} font-bold text-[#1e1e1e] text-center`}>
        {title} (Fecha {fase})
      </h3>

      <div className="w-full border border-white overflow-hidden shadow-xs bg-white/40 backdrop-blur-sm">
        <table className="w-full text-left border-collapse whitespace-nowrap">
          <thead>
            <tr className="bg-gradient-to-l from-gray-800 to-black text-white text-[10px] md:text-xs uppercase tracking-wider font-bold">
              <th className={`${isCompact ? 'p-2' : 'p-3 md:p-4'} text-center border-b border-white`}>POS</th>
              <th className={`${isCompact ? 'p-2' : 'p-3 md:p-4'} border-b border-white`}>Participante</th>
              <th className={`${isCompact ? 'p-2' : 'p-3 md:p-4'} text-center border-b border-white`}>PTS</th>
              <th className={`${isCompact ? 'p-2' : 'p-3 md:p-4'} text-center border-b border-white text-gray-300`}>PLENOS</th>
              <th className={`${isCompact ? 'p-2' : 'p-3 md:p-4'} text-center border-b border-white text-gray-300`}>ACIERTOS</th>
            </tr>
          </thead>
          <tbody>
            {users.map((user, idx) => {
              if (user.pts === 0) return null

              return (
                <tr
                  key={user.id}
                  className={`border-b border-white transition-all duration-700 ease-in-out ${
                    idx % 2 !== 0 ? 'bg-gray-50/50' : 'bg-transparent'
                  }`}
                >
                  <td className={`${isCompact ? 'p-2 text-xs md:text-sm' : 'p-3 md:p-4 text-sm md:text-base'} text-center font-bold text-black/90`}>
                    {idx + 1}
                  </td>
                  <td className={`${isCompact ? 'p-2 text-xs md:text-sm' : 'p-3 md:p-4 text-sm md:text-lg'} font-semibold text-black/90 flex items-center gap-2 md:gap-3`}>
                    <span className="truncate">{user.display_name}</span>
                  </td>
                  <td className={`${isCompact ? 'p-2 text-sm md:text-base' : 'p-3 md:p-4 text-base md:text-lg'} text-center font-bold text-gray-900`}>
                    {user.pts}
                  </td>
                  <td className={`${isCompact ? 'p-2 text-xs md:text-sm' : 'p-3 md:p-4 text-sm md:text-base'} text-center text-black/90 font-medium`}>
                    {user.plenos}
                  </td>
                  <td className={`${isCompact ? 'p-2 text-xs md:text-sm' : 'p-3 md:p-4 text-sm md:text-base'} text-center text-black/90 font-medium`}>
                    {user.aciertos}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
