'use client'

import { useEffect, useState, useRef, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Database } from '@/types/database.types'
import {
  type Competition,
  COMPETITION_CHANGE_EVENT,
  getStoredCompetition,
  getTeamBadgeUrl,
  setStoredCompetition,
} from '@/lib/utils'

type Team = Database['public']['Tables']['teams']['Row']
type Match = Database['public']['Tables']['matches']['Row']

type MatchWithTeams = Match & {
  home_team: Team | null
  away_team: Team | null
}

type TeamStanding = Team & {
  pj: number
  pg: number
  pe: number
  pp: number
  pts: number
  gf: number
  gc: number
}

type PlayoffTie = {
  id: string | number
  round_name: string | null
  team1: Team | null
  team2: Team | null
  seed1: string | null
  seed2: string | null
  team1_goals: number | null
  team2_goals: number | null
  team1_penalties: number | null
  team2_penalties: number | null
  isFinished: boolean
  winnerId: number | null
  statusText: string | null
}

const COMPETITIONS: { id: Competition; label: string }[] = [
  { id: 'liga', label: 'Liga' },
  { id: 'futsal', label: 'Futsal' },
  { id: 'futsal_femenino', label: 'Futsal Fem.' },
]

const FUTSAL_ZONES = ['A', 'B', 'C', 'D']

export default function LeagueView() {
  const [competition, setCompetition] = useState<Competition>(() => getStoredCompetition('liga'))
  const [standings, setStandings] = useState<TeamStanding[]>([])
  const [zoneStandings, setZoneStandings] = useState<Record<string, TeamStanding[]>>({})

  const [playins, setPlayins] = useState<PlayoffTie[]>([])
  const [quarters, setQuarters] = useState<PlayoffTie[]>([])
  const [semis, setSemis] = useState<PlayoffTie[]>([])
  const [finalTie, setFinalTie] = useState<PlayoffTie | null>(null)
  const [thirdFourthTie, setThirdFourthTie] = useState<PlayoffTie | null>(null)

  const [loading, setLoading] = useState(true)
  const [isFadingOut, setIsFadingOut] = useState(false)

  const videoRef = useRef<HTMLVideoElement>(null)
  const [activeRow, setActiveRow] = useState(0)
  const [activeBracket, setActiveBracket] = useState(0)
  const isFutsalLike = competition !== 'liga'
  const totalBrackets = isFutsalLike ? 12 : 8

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

      const fetchTeamsPromise = supabase.from('teams').select('*').eq('competition', comp)
      const fetchMatchesPromise = supabase
        .from('matches')
        .select(`*, home_team:teams!matches_home_team_id_fkey(*), away_team:teams!matches_away_team_id_fkey(*)`)
        .eq('competition', comp)

      const [teamsResponse, matchesResponse] = await Promise.all([
        fetchTeamsPromise,
        fetchMatchesPromise,
        minimumLoadTimePromise,
      ])

      const teamsData = (teamsResponse.data as Team[]) || []
      const matchesData = (matchesResponse.data as MatchWithTeams[]) || []

      const stats: Record<number, TeamStanding> = {}
      teamsData.forEach((t) => {
        stats[t.id] = { ...t, pj: 0, pg: 0, pe: 0, pp: 0, pts: 0, gf: 0, gc: 0 }
      })

      const futsalLike = comp !== 'liga'
      const regularMatches = matchesData.filter((m) =>
        futsalLike ? m.stage_type === 'group' || (!m.round_name && m.fase <= 3) : !m.round_name && m.fase < 10
      )

      regularMatches.forEach((m) => {
        if (m.home_goals !== null && m.away_goals !== null && m.home_team_id && m.away_team_id) {
          if (!stats[m.home_team_id] || !stats[m.away_team_id]) return
          const hg = m.home_goals
          const ag = m.away_goals

          stats[m.home_team_id].pj++
          stats[m.away_team_id].pj++
          stats[m.home_team_id].gf += hg
          stats[m.home_team_id].gc += ag
          stats[m.away_team_id].gf += ag
          stats[m.away_team_id].gc += hg

          if (hg > ag) {
            stats[m.home_team_id].pg++
            stats[m.home_team_id].pts += 3
            stats[m.away_team_id].pp++
          } else if (hg < ag) {
            stats[m.away_team_id].pg++
            stats[m.away_team_id].pts += 3
            stats[m.home_team_id].pp++
          } else {
            stats[m.home_team_id].pe++
            stats[m.away_team_id].pe++
            stats[m.home_team_id].pts += 1
            stats[m.away_team_id].pts += 1
          }
        }
      })

      const sortTeams = (list: TeamStanding[]) =>
        list.sort((a, b) => {
          const difA = a.gf - a.gc
          const difB = b.gf - b.gc
          return b.pts - a.pts || difB - difA || b.gf - a.gf || (a.name > b.name ? 1 : -1)
        })

      const sortedStandings = sortTeams(Object.values(stats))
      setStandings(sortedStandings)

      if (futsalLike) {
        const byZone: Record<string, TeamStanding[]> = {}
        FUTSAL_ZONES.forEach((z) => {
          byZone[z] = sortTeams(Object.values(stats).filter((t) => (t.zone_code || '').toUpperCase() === z))
        })
        setZoneStandings(byZone)
      } else {
        setZoneStandings({})
      }

      const playoffTies = processPlayoffs(matchesData)

      const dbPlayins = playoffTies.filter((t) => t.round_name?.toLowerCase().includes('repechaje'))
      const dbQuarters = playoffTies.filter((t) => t.round_name?.toLowerCase().includes('cuarto'))
      const dbSemis = playoffTies.filter((t) => t.round_name?.toLowerCase().includes('semi'))
      const dbFinal = playoffTies.find(
        (t) => t.round_name?.toLowerCase().includes('final') && !t.round_name?.toLowerCase().includes('tercer')
      )
      const dbThird = playoffTies.find((t) => t.round_name?.toLowerCase().includes('tercer'))

      if (futsalLike) {
        const playinLabels = ['2A vs 3D', '2B vs 3C', '2C vs 3B', '2D vs 3A']
        setPlayins(
          Array.from({ length: 4 }).map((_, i) => dbPlayins[i] || createEmptyTie(`p-${i}`, undefined, undefined, playinLabels[i]))
        )
        const futsalQuarterLabels = ['1A vs Gan. P2', '1B vs Gan. P1', '1C vs Gan. P4', '1D vs Gan. P3']
        setQuarters(
          Array.from({ length: 4 }).map(
            (_, i) => dbQuarters[i] || createEmptyTie(`q-${i}`, undefined, undefined, futsalQuarterLabels[i])
          )
        )
      } else {
        setPlayins([])
        setQuarters(
          Array.from({ length: 4 }).map((_, i) => {
            if (dbQuarters[i]) return dbQuarters[i]
            let homeTeam: Team | undefined
            let awayTeam: Team | undefined
            if (sortedStandings.length >= 8) {
              if (i === 0) { homeTeam = sortedStandings[0]; awayTeam = sortedStandings[7] }
              if (i === 1) { homeTeam = sortedStandings[3]; awayTeam = sortedStandings[4] }
              if (i === 2) { homeTeam = sortedStandings[1]; awayTeam = sortedStandings[6] }
              if (i === 3) { homeTeam = sortedStandings[2]; awayTeam = sortedStandings[5] }
            }
            return createEmptyTie(`q-${i}`, homeTeam, awayTeam)
          })
        )
      }

      setSemis(Array.from({ length: 2 }).map((_, i) => dbSemis[i] || createEmptyTie(`s-${i}`)))
      setFinalTie(dbFinal || createEmptyTie('f-0'))
      setThirdFourthTie(dbThird || createEmptyTie('tf-0'))
    } catch (err) {
      console.error('Error cargando tabla:', err)
    } finally {
      setIsFadingOut(true)
      setTimeout(() => setLoading(false), 400)
    }
  }, [])

  useEffect(() => {
    loadData(competition)
  }, [competition, loadData])

  function processPlayoffs(matches: MatchWithTeams[]): PlayoffTie[] {
    const playoffMatches = matches.filter((m) => m.round_name)
    const tiesMap = new Map<number, MatchWithTeams[]>()

    playoffMatches.forEach((m) => {
      const tieId = m.aggregate_tie_id || m.id
      if (!tiesMap.has(tieId)) tiesMap.set(tieId, [])
      tiesMap.get(tieId)!.push(m)
    })

    return Array.from(tiesMap.values()).map((tieMatches) => {
      tieMatches.sort((a, b) => (a.leg || 1) - (b.leg || 1))
      const leg1 = tieMatches[0]
      const leg2 = tieMatches.length > 1 ? tieMatches[1] : null

      const team1 = leg1.home_team
      const team2 = leg1.away_team

      let team1_goals: number | null = null
      let team2_goals: number | null = null
      let isFinished = false
      let statusText: string | null = null

      if (leg1.status === 'finished') {
        team1_goals = leg1.home_goals || 0
        team2_goals = leg1.away_goals || 0

        if (leg2) {
          if (leg2.status === 'finished') {
            team1_goals += leg2.away_goals || 0
            team2_goals += leg2.home_goals || 0
            isFinished = true
          } else {
            statusText = 'Parcial'
          }
        } else {
          if (leg1.aggregate_tie_id) {
            statusText = 'Parcial'
          } else {
            isFinished = true
          }
        }
      }

      let team1_penalties: number | null = null
      let team2_penalties: number | null = null

      if (isFinished) {
        if (leg2) {
          team1_penalties = leg2.away_penalties
          team2_penalties = leg2.home_penalties
        } else {
          team1_penalties = leg1.home_penalties
          team2_penalties = leg1.away_penalties
        }
      }

      let winnerId: number | null = null
      if (isFinished && team1_goals !== null && team2_goals !== null) {
        if (team1_goals > team2_goals) winnerId = team1?.id || null
        else if (team2_goals > team1_goals) winnerId = team2?.id || null
        else if (team1_penalties !== null && team2_penalties !== null) {
          if (team1_penalties > team2_penalties) winnerId = team1?.id || null
          else if (team2_penalties > team1_penalties) winnerId = team2?.id || null
        }
      }

      return {
        id: leg1.aggregate_tie_id || leg1.id,
        round_name: leg1.round_name,
        team1,
        team2,
        seed1: leg1.home_seed || null,
        seed2: leg1.away_seed || null,
        team1_goals,
        team2_goals,
        team1_penalties,
        team2_penalties,
        isFinished,
        winnerId,
        statusText,
      }
    })
  }

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = 2.0
  }, [loading])

  useEffect(() => {
    if (standings.length > 0) {
      const interval = setInterval(() => setActiveRow((prev) => (prev + 1) % standings.length), 1500)
      return () => clearInterval(interval)
    }
  }, [standings.length])

  useEffect(() => {
    const interval = setInterval(() => setActiveBracket((prev) => (prev + 1) % totalBrackets), 1500)
    return () => clearInterval(interval)
  }, [totalBrackets])

  if (loading || !finalTie || !thirdFourthTie) {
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

  const activeZones = competition === 'futsal_femenino' ? ['A'] : FUTSAL_ZONES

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

        <div className="w-full max-w-4xl mx-auto space-y-12 px-2 md:px-0 flex flex-col">
          {/* Tablas de Posiciones */}
          <div className="w-full">
            <div className="animate-fade-up mb-8 flex flex-col items-center justify-center" style={{ animationDelay: '100ms' }}>
              <h2 className="text-3xl md:text-5xl font-bold text-[#1e1e1e] tracking-tight text-center">
                {isFutsalLike ? 'Posiciones por Zona' : 'Posiciones'}
              </h2>
              {isFutsalLike && (
                <p className="text-xs md:text-sm font-semibold text-black/60 mt-2 text-center">
                  1ro pasa directo a Cuartos · 2do y 3ro juegan Repechaje
                </p>
              )}
            </div>

            {isFutsalLike ? (
              <div className={`grid grid-cols-1 ${activeZones.length > 1 ? 'md:grid-cols-2' : ''} gap-6`}>
                {activeZones.map((zone, zIdx) => {
                  const zoneTeams = zoneStandings[zone] || []
                  return (
                    <div
                      key={zone}
                      className="w-full border border-white overflow-hidden animate-fade-up shadow-xs bg-white/40 backdrop-blur-sm"
                      style={{ animationDelay: `${200 + zIdx * 80}ms` }}
                    >
                      <div className="bg-linear-to-l from-[#2980FF] to-[#043AB7] text-white px-4 py-2 font-black uppercase tracking-wider text-sm">
                        {competition === 'futsal_femenino' ? 'Tabla General' : `Zona ${zone}`}
                      </div>
                      <StandingsTable teams={zoneTeams} competition={competition} activeRow={activeRow} compact />
                    </div>
                  )
                })}
              </div>
            ) : (
              <div
                className="w-full border border-white overflow-hidden animate-fade-up shadow-xs bg-white/40 backdrop-blur-sm"
                style={{ animationDelay: '200ms' }}
              >
                <StandingsTable teams={standings} competition="liga" activeRow={activeRow} />
              </div>
            )}
          </div>

          {/* Fase Final */}
          <div className="w-full mt-4 pb-12">
            <div className="animate-fade-up mb-8 flex flex-col items-center justify-center" style={{ animationDelay: '400ms' }}>
              <h2 className="text-3xl md:text-5xl font-bold text-[#1e1e1e] tracking-tight mb-2 text-center">Fase Final</h2>
              <p className="text-sm md:text-base font-bold text-black/70 border-b-2 border-[#043AB7] pb-1 text-center">
                {isFutsalLike ? 'Repechaje y Playoffs' : 'Los cruces hasta el momento'}
              </p>
            </div>

            <div className="w-full pb-6">
              <div className="flex flex-col md:flex-row justify-between gap-6 md:gap-3 relative z-10 items-center md:items-stretch">
                {isFutsalLike && playins.length > 0 && (
                  <div className="flex flex-col gap-4 w-full md:w-1/4 justify-around">
                    <h3 className="text-xs font-black uppercase text-center text-[#043AB7] tracking-wider">Repechaje</h3>
                    {playins.map((tie, idx) => (
                      <BracketCard
                        key={tie.id}
                        tie={tie}
                        competition={competition}
                        playoffLabel={`2${FUTSAL_ZONES[idx]} vs 3${FUTSAL_ZONES[3 - idx]}`}
                        delay={450 + idx * 80}
                        isActive={activeBracket === idx}
                      />
                    ))}
                  </div>
                )}

                <div className={`flex flex-col gap-4 w-full ${isFutsalLike ? 'md:w-1/4' : 'md:w-1/3'} justify-around`}>
                  {isFutsalLike && (
                    <h3 className="text-xs font-black uppercase text-center text-[#043AB7] tracking-wider">Cuartos</h3>
                  )}
                  {quarters.map((tie, idx) => (
                    <BracketCard
                      key={tie.id}
                      tie={tie}
                      competition={competition}
                      playoffLabel={isFutsalLike ? `1${FUTSAL_ZONES[idx]} vs Gan. R${idx + 1}` : getQuarterFinalLabel(idx)}
                      delay={500 + idx * 100}
                      isActive={activeBracket === (isFutsalLike ? idx + 4 : idx)}
                    />
                  ))}
                </div>

                <div className={`flex flex-col gap-6 w-full ${isFutsalLike ? 'md:w-1/4' : 'md:w-1/3'} justify-around md:py-10 mt-4 md:mt-0`}>
                  {isFutsalLike && (
                    <h3 className="text-xs font-black uppercase text-center text-[#043AB7] tracking-wider">Semis</h3>
                  )}
                  {semis.map((tie, idx) => (
                    <BracketCard
                      key={tie.id}
                      tie={tie}
                      competition={competition}
                      playoffLabel={getSemiLabel(idx)}
                      delay={900 + idx * 120}
                      isActive={activeBracket === (isFutsalLike ? idx + 8 : idx + 4)}
                    />
                  ))}
                </div>

                <div className={`flex flex-col w-full ${isFutsalLike ? 'md:w-1/4' : 'md:w-1/3'} mt-4 md:mt-0 relative justify-center gap-8 md:gap-4`}>
                  <div className="flex flex-col justify-center">
                    <BracketCard
                      tie={finalTie}
                      competition={competition}
                      playoffLabel="Ganador S1 vs Ganador S2"
                      delay={1200}
                      isActive={activeBracket === (isFutsalLike ? 10 : 6)}
                      isFinal
                    />
                  </div>

                  <div className="flex flex-col items-center">
                    <h3 className="animate-fade-up text-[11px] md:text-sm font-bold text-[#1e1e1e] mb-2 text-center uppercase tracking-wide" style={{ animationDelay: '1300ms' }}>
                      3ro y 4to Puesto
                    </h3>
                    <div className="w-full">
                      <BracketCard
                        tie={thirdFourthTie}
                        competition={competition}
                        playoffLabel="Perdedor S1 vs Perdedor S2"
                        delay={1400}
                        isActive={activeBracket === (isFutsalLike ? 11 : 7)}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function StandingsTable({
  teams,
  competition,
  activeRow,
  compact,
}: {
  teams: TeamStanding[]
  competition: Competition
  activeRow: number
  compact?: boolean
}) {
  return (
    <table className="w-full text-left border-collapse whitespace-nowrap">
      <thead>
        <tr className="bg-linear-to-l from-[#2980FF] to-[#043AB7] text-white text-[10px] md:text-xs uppercase tracking-wider font-bold">
          <th className={`${compact ? 'p-2' : 'p-3 md:p-4'} text-center border-b border-white`}>POS</th>
          <th className={`${compact ? 'p-2' : 'p-3 md:p-4'} border-b border-white`}>Equipo</th>
          <th className={`${compact ? 'p-2' : 'p-3 md:p-4'} text-center border-b border-white`}>PTS</th>
          <th className={`${compact ? 'p-2' : 'p-3 md:p-4'} text-center border-b border-white text-gray-200`}>PJ</th>
          {!compact && (
            <>
              <th className="p-3 md:p-4 text-center border-b border-white text-gray-200">PG</th>
              <th className="p-3 md:p-4 text-center border-b border-white text-gray-200">PE</th>
              <th className="p-3 md:p-4 text-center border-b border-white text-gray-200">PP</th>
            </>
          )}
          {compact && (
            <th className="p-2 text-center border-b border-white text-gray-200">DG</th>
          )}
        </tr>
      </thead>
      <tbody>
        {teams.map((team, idx) => {
          const badge = getTeamBadgeUrl(team.badge_svg, competition, 'mono')
          const zoneBadgeClass =
            competition === 'futsal'
              ? idx === 0
                ? 'border-l-4 border-l-green-500'
                : idx === 1 || idx === 2
                  ? 'border-l-4 border-l-[#043AB7]'
                  : 'border-l-4 border-l-transparent'
              : ''

          return (
            <tr
              key={team.id}
              className={`border-b border-white transition-all duration-700 ease-in-out ${zoneBadgeClass} ${
                idx % 2 !== 0 ? 'bg-gray-50/50' : 'bg-transparent'
              } ${activeRow === idx ? 'bg-gray-300/10' : ''}`}
            >
              <td className={`${compact ? 'p-2' : 'p-3 md:p-4'} text-center font-bold text-black/90 text-sm`}>
                {idx + 1}
              </td>
              <td className={`${compact ? 'p-2' : 'p-3 md:p-4'} font-semibold text-black/90 text-sm flex items-center gap-2`}>
                {badge ? (
                  <img src={badge} alt={team.name} className={`${compact ? 'w-6 h-6' : 'w-7 h-7 md:w-9 md:h-9'} object-contain`} />
                ) : (
                  <div className={`${compact ? 'w-6 h-6' : 'w-7 h-7 md:w-9 md:h-9'} flex items-center justify-center text-black/90 border border-black/90 rounded-full`}>
                    <ShieldIcon />
                  </div>
                )}
                <span className="truncate">{compact ? team.short_name || team.name : team.name}</span>
              </td>
              <td className={`${compact ? 'p-2' : 'p-3 md:p-4'} text-center font-bold text-gray-900 text-sm md:text-base`}>
                {team.pts}
              </td>
              <td className={`${compact ? 'p-2' : 'p-3 md:p-4'} text-center text-black/90 font-medium text-sm`}>
                {team.pj}
              </td>
              {!compact && (
                <>
                  <td className="p-3 md:p-4 text-center text-black/90 font-medium text-sm">{team.pg}</td>
                  <td className="p-3 md:p-4 text-center text-black/90 font-medium text-sm">{team.pe}</td>
                  <td className="p-3 md:p-4 text-center text-black/90 font-medium text-sm">{team.pp}</td>
                </>
              )}
              {compact && (
                <td className="p-2 text-center text-black/90 font-medium text-sm">
                  {team.gf - team.gc}
                </td>
              )}
            </tr>
          )
        })}
        {teams.length === 0 && (
          <tr>
            <td colSpan={compact ? 5 : 7} className="p-6 text-center text-black/60 font-medium text-sm">
              Sin equipos asignados aún.
            </td>
          </tr>
        )}
      </tbody>
    </table>
  )
}

function BracketCard({
  tie,
  competition,
  playoffLabel,
  delay,
  isActive,
  isFinal,
}: {
  tie: PlayoffTie
  competition: Competition
  playoffLabel: string
  delay: number
  isActive: boolean
  isFinal?: boolean
}) {
  const [localLabel, visitLabel] = playoffLabel.split(' vs ')

  const t1Short = tie.team1?.short_name || tie.team1?.name || tie.seed1 || localLabel
  const t2Short = tie.team2?.short_name || tie.team2?.name || tie.seed2 || visitLabel

  const t1Badge = getTeamBadgeUrl(tie.team1?.badge_svg, competition, 'mono')
  const t2Badge = getTeamBadgeUrl(tie.team2?.badge_svg, competition, 'mono')

  const isT1Winner = tie.isFinished && tie.winnerId === tie.team1?.id
  const isT2Winner = tie.isFinished && tie.winnerId === tie.team2?.id

  const getTeamStyle = (isWinner: boolean) => {
    if (!tie.isFinished) return 'text-black/90 font-bold'
    return isWinner ? 'text-black font-black' : 'text-black/40 font-medium'
  }

  const getScoreStyle = (isWinner: boolean) => {
    if (!tie.isFinished) return 'text-gray-900 font-bold'
    return isWinner ? 'text-black font-black' : 'text-gray-400 font-medium'
  }

  const t1Penalties = tie.team1_penalties !== null ? `(${tie.team1_penalties})` : ''
  const t2Penalties = tie.team2_penalties !== null ? `(${tie.team2_penalties})` : ''

  return (
    <div
      className="animate-fade-up overflow-hidden flex flex-col font-medium border border-white w-full mx-auto transition-all duration-700 ease-in-out shadow-sm"
      style={{ animationDelay: `${delay}ms` }}
    >
      <div
        className={`backdrop-blur-md text-[9px] md:text-[10px] uppercase text-center py-1.5 tracking-wider font-bold bg-linear-to-l from-[#2980FF] to-[#043AB7] flex items-center justify-center gap-1 ${
          isFinal ? 'text-[#d5b15e]' : 'text-white'
        }`}
      >
        <span>{isFinal ? 'GRAN FINAL' : tie.round_name || playoffLabel}</span>
        {tie.statusText && (
          <span className="text-[8px] opacity-80 normal-case bg-white/20 px-1.5 rounded">- {tie.statusText}</span>
        )}
      </div>

      <div className={`flex items-center justify-between p-2 border-b border-white transition-colors duration-500 ${isActive ? 'bg-gray-100' : 'bg-white/40'}`}>
        <div className="flex items-center gap-2">
          {t1Badge ? (
            <img src={t1Badge} alt="" className={`w-6 h-6 object-contain ${!tie.isFinished || isT1Winner ? 'opacity-100' : 'opacity-40 grayscale-[30%]'}`} />
          ) : (
            <div className="w-5 h-5 flex items-center justify-center text-black/40 border border-black/40 rounded-full">
              <ShieldIcon />
            </div>
          )}
          <span className={`text-xs md:text-sm ${getTeamStyle(isT1Winner)}`}>{t1Short}</span>
        </div>
        <div className="flex items-center gap-1">
          {t1Penalties && <span className="text-[10px] text-gray-500 font-bold">{t1Penalties}</span>}
          <span className={`ml-1 text-sm ${getScoreStyle(isT1Winner)}`}>{tie.team1_goals ?? '-'}</span>
        </div>
      </div>

      <div className={`flex items-center justify-between p-2 transition-colors duration-500 ${isActive ? 'bg-gray-100' : 'bg-white/40'}`}>
        <div className="flex items-center gap-2">
          {t2Badge ? (
            <img src={t2Badge} alt="" className={`w-6 h-6 object-contain ${!tie.isFinished || isT2Winner ? 'opacity-100' : 'opacity-40 grayscale-[30%]'}`} />
          ) : (
            <div className="w-5 h-5 flex items-center justify-center text-black/40 border border-black/40 rounded-full">
              <ShieldIcon />
            </div>
          )}
          <span className={`text-xs md:text-sm ${getTeamStyle(isT2Winner)}`}>{t2Short}</span>
        </div>
        <div className="flex items-center gap-1">
          {t2Penalties && <span className="text-[10px] text-gray-500 font-bold">{t2Penalties}</span>}
          <span className={`ml-1 text-sm ${getScoreStyle(isT2Winner)}`}>{tie.team2_goals ?? '-'}</span>
        </div>
      </div>
    </div>
  )
}

function ShieldIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-full h-full p-1">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </svg>
  )
}

function createEmptyTie(id: string, team1?: Team, team2?: Team, fallbackLabel?: string): PlayoffTie {
  const [seed1, seed2] = fallbackLabel ? fallbackLabel.split(' vs ') : [null, null]
  return {
    id,
    round_name: null,
    team1: team1 || null,
    team2: team2 || null,
    seed1: seed1 || null,
    seed2: seed2 || null,
    team1_goals: null,
    team2_goals: null,
    team1_penalties: null,
    team2_penalties: null,
    isFinished: false,
    winnerId: null,
    statusText: null,
  }
}

function getQuarterFinalLabel(index: number) {
  const matchups = ['1ro vs 8vo', '4to vs 5to', '2do vs 7mo', '3ro vs 6to']
  return matchups[index] || 'TBD vs TBD'
}

function getSemiLabel(index: number) {
  const matchups = ['Ganador C1 vs Ganador C2', 'Ganador C3 vs Ganador C4']
  return matchups[index] || 'TBD vs TBD'
}
