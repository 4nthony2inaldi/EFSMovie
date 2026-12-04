'use client';

import { useEffect, useState, useCallback, Fragment, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { Header } from '@/components/layout/header';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { BudgetTracker } from '@/components/auction/budget-tracker';
import { AuctionCountdown } from '@/components/auction/auction-countdown';
import { formatCurrency, getMonthName, formatDate } from '@/lib/utils';
import { formatScore } from '@/lib/scoring';
import { cn } from '@/lib/utils';
import type { Auction, Movie, Bid, Team, ReleaseType } from '@/types';
import { MONTH_NAMES } from '@/types';
import {
  ArrowLeft,
  Film,
  Check,
  Loader2,
  DollarSign,
  Trophy,
  AlertTriangle,
  Send,
  X,
  Trash2,
  Globe,
  Plus,
  User,
  ListOrdered,
  ChevronDown,
  ChevronRight,
  Users,
} from 'lucide-react';
import { AuctionTmdbBrowser } from '@/components/auction/auction-tmdb-browser';
import { BidPriorityManager } from '@/components/auction/bid-priority-manager';
import { useLeague } from '@/contexts/league-context';

export default function AuctionDetailPage({
  params,
}: {
  params: { id: string };
}) {
  const router = useRouter();
  const supabase = createClient();
  const auctionId = params.id;
  const { currentTeam } = useLeague();
  const [auction, setAuction] = useState<Auction | null>(null);
  const [movies, setMovies] = useState<Movie[]>([]);
  const [bids, setBids] = useState<Map<string, number>>(new Map());
  const [savedBids, setSavedBids] = useState<Map<string, number>>(new Map());
  const [priorities, setPriorities] = useState<Map<string, number>>(new Map());
  const [savedPriorities, setSavedPriorities] = useState<Map<string, number>>(new Map());
  const [team, setTeam] = useState<Team | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [results, setResults] = useState<any[] | null>(null);
  const [teamCount, setTeamCount] = useState(0);
  const [seasonEndMonth, setSeasonEndMonth] = useState<number | null>(null);
  const [seasonEndYear, setSeasonEndYear] = useState<number | null>(null);
  const [showTmdbBrowser, setShowTmdbBrowser] = useState(false);
  const [showMobilePriority, setShowMobilePriority] = useState(false);
  const [expandedBids, setExpandedBids] = useState<Set<string>>(new Set());
  const [expandedTeams, setExpandedTeams] = useState<Set<string>>(new Set());
  const [resultsView, setResultsView] = useState<'by-movie' | 'by-team'>('by-movie');
  const [existingTmdbIds, setExistingTmdbIds] = useState<number[]>([]);
  const [userAddedCount, setUserAddedCount] = useState(0);
  const [userAddedMovieIds, setUserAddedMovieIds] = useState<Set<string>>(new Set());

  const MAX_USER_ADDITIONS = 2;

  // Load auction data
  useEffect(() => {
    async function loadData() {
      setLoading(true);

      // Get current user
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        router.push('/login');
        return;
      }

      // Use current team from context
      if (!currentTeam) return;
      setTeam(currentTeam);

      // Get auction with league info
      const { data: auctionData } = await supabase
        .from('auctions')
        .select('*, league:leagues(id, season_end_month, season_end_year)')
        .eq('id', auctionId)
        .single();

      if (!auctionData) return;
      setAuction(auctionData);

      // Get team count and season end from league
      const league = auctionData.league as { id: string; season_end_month: number; season_end_year: number } | null;
      if (league) {
        const { count } = await supabase
          .from('teams')
          .select('*', { count: 'exact', head: true })
          .eq('league_id', league.id);
        setTeamCount(count || 0);
        setSeasonEndMonth(league.season_end_month);
        setSeasonEndYear(league.season_end_year);
      }

      // Get auction movies with added_by_team_id
      const { data: auctionMovies } = await supabase
        .from('auction_movies')
        .select('movie_id, added_by_team_id, movie:movies(*)')
        .eq('auction_id', auctionId);

      const movieList = (auctionMovies || [])
        .map((am) => (am as unknown as { movie: Movie }).movie)
        .filter((m): m is Movie => m != null);
      setMovies(movieList);

      // Track TMDB IDs and user-added movies
      const tmdbIds: number[] = [];
      const userAdded = new Set<string>();
      let userAddCount = 0;

      auctionMovies?.forEach((am: any) => {
        if (am.movie?.tmdb_id) {
          tmdbIds.push(am.movie.tmdb_id);
        }
        if (am.added_by_team_id) {
          userAdded.add(am.movie_id);
          if (am.added_by_team_id === currentTeam.id) {
            userAddCount++;
          }
        }
      });

      setExistingTmdbIds(tmdbIds);
      setUserAddedMovieIds(userAdded);
      setUserAddedCount(userAddCount);

      // Get existing bids
      const { data: existingBids } = await supabase
        .from('bids')
        .select('*')
        .eq('auction_id', auctionId)
        .eq('team_id', currentTeam.id);

      const bidMap = new Map<string, number>();
      const priorityMap = new Map<string, number>();
      existingBids?.forEach((bid) => {
        bidMap.set(bid.movie_id, bid.amount);
        if (bid.priority !== null && bid.priority !== undefined) {
          priorityMap.set(bid.movie_id, bid.priority);
        }
      });
      setBids(new Map(bidMap));
      setSavedBids(new Map(bidMap));
      setPriorities(new Map(priorityMap));
      setSavedPriorities(new Map(priorityMap));

      // If resolved, get results
      if (auctionData.status === 'resolved') {
        const { data: allBids } = await supabase
          .from('bids')
          .select(`
            *,
            team:teams(id, name)
          `)
          .eq('auction_id', auctionId);

        const { data: teamMovies } = await supabase
          .from('team_movies')
          .select(`
            *,
            team:teams(id, name)
          `)
          .eq('auction_id', auctionId);

        // Build results
        const resultsData = movieList.map((movie) => {
          const ownership = teamMovies?.find((tm) => tm.movie_id === movie.id);
          const yourBid = existingBids?.find((b) => b.movie_id === movie.id);
          // Get all bids for this movie, sorted by amount (descending), then by priority (ascending)
          const movieBids = (allBids || [])
            .filter((b: any) => b.movie_id === movie.id)
            .sort((a: any, b: any) => {
              // Sort by amount descending first
              if (b.amount !== a.amount) return b.amount - a.amount;
              // Then by priority ascending (lower priority number = higher priority)
              const aPriority = a.priority ?? Infinity;
              const bPriority = b.priority ?? Infinity;
              return aPriority - bPriority;
            })
            .map((b: any) => ({
              team_id: b.team_id,
              team_name: b.team?.name || 'Unknown',
              amount: b.amount,
              priority: b.priority,
            }));

          return {
            movie,
            winner: ownership?.team || null,
            winning_bid: ownership?.winning_bid || 0,
            your_bid: yourBid?.amount || null,
            all_bids: movieBids,
            status: ownership
              ? ownership.team_id === currentTeam.id
                ? 'won'
                : 'outbid'
              : yourBid
                ? 'unowned'
                : 'no_bid',
          };
        });

        setResults(resultsData);
      }

      setLoading(false);
    }

    loadData();
  }, [auctionId, supabase, router, currentTeam]);

  // Reload movies when a new movie is added via TMDB browser
  const reloadMovies = useCallback(async () => {
    if (!team) return;

    const { data: auctionMovies } = await supabase
      .from('auction_movies')
      .select('movie_id, added_by_team_id, movie:movies(*)')
      .eq('auction_id', auctionId);

    const movieList = (auctionMovies || [])
      .map((am) => (am as unknown as { movie: Movie }).movie)
      .filter((m): m is Movie => m != null);
    setMovies(movieList);

    // Update TMDB IDs and user-added movies
    const tmdbIds: number[] = [];
    const userAdded = new Set<string>();
    let userAddCount = 0;

    auctionMovies?.forEach((am: any) => {
      if (am.movie?.tmdb_id) {
        tmdbIds.push(am.movie.tmdb_id);
      }
      if (am.added_by_team_id) {
        userAdded.add(am.movie_id);
        if (am.added_by_team_id === team.id) {
          userAddCount++;
        }
      }
    });

    setExistingTmdbIds(tmdbIds);
    setUserAddedMovieIds(userAdded);
    setUserAddedCount(userAddCount);
  }, [auctionId, supabase, team]);

  // Handle bid change (local only - not saved until submit)
  const handleBidChange = (movieId: string, amount: number) => {
    setBids((prev) => {
      const next = new Map(prev);
      if (amount > 0) {
        next.set(movieId, amount);
      } else {
        next.delete(movieId);
      }
      return next;
    });
    setSubmitSuccess(false);
  };

  // Clear a single bid
  const handleClearBid = (movieId: string) => {
    setBids((prev) => {
      const next = new Map(prev);
      next.delete(movieId);
      return next;
    });
    setSubmitSuccess(false);
  };

  // Check if there are unsaved changes
  const hasUnsavedChanges = useCallback(() => {
    // Check bids
    if (bids.size !== savedBids.size) return true;
    const bidEntries = Array.from(bids.entries());
    for (const [movieId, amount] of bidEntries) {
      if (savedBids.get(movieId) !== amount) return true;
    }
    const savedKeys = Array.from(savedBids.keys());
    for (const movieId of savedKeys) {
      if (!bids.has(movieId)) return true;
    }
    // Check priorities
    if (priorities.size !== savedPriorities.size) return true;
    const priorityEntries = Array.from(priorities.entries());
    for (const [movieId, priority] of priorityEntries) {
      if (savedPriorities.get(movieId) !== priority) return true;
    }
    const savedPriorityKeys = Array.from(savedPriorities.keys());
    for (const movieId of savedPriorityKeys) {
      if (!priorities.has(movieId)) return true;
    }
    return false;
  }, [bids, savedBids, priorities, savedPriorities]);

  // Submit all bids
  const submitBids = async () => {
    if (!team || !auctionId) {
      console.error('Submit failed: missing team or auctionId', { team, auctionId });
      alert('Error: Missing team or auction information. Please refresh the page.');
      return;
    }

    setSubmitting(true);
    setSubmitSuccess(false);

    try {
      // Build upsert array for all bids (including priorities)
      const bidUpserts = Array.from(bids.entries())
        .filter(([_, amount]) => amount > 0)
        .map(([movieId, amount]) => ({
          auction_id: auctionId,
          team_id: team.id,
          movie_id: movieId,
          amount,
          priority: priorities.get(movieId) ?? null,
          updated_at: new Date().toISOString(),
        }));

      // Delete bids that were removed (in savedBids but not in current bids or amount is 0)
      const deletedMovieIds = Array.from(savedBids.keys()).filter(
        movieId => !bids.has(movieId) || bids.get(movieId) === 0
      );

      if (deletedMovieIds.length > 0) {
        const { error: deleteError } = await supabase
          .from('bids')
          .delete()
          .eq('auction_id', auctionId)
          .eq('team_id', team.id)
          .in('movie_id', deletedMovieIds);

        if (deleteError) {
          console.error('Failed to delete bids:', deleteError);
          alert(`Error deleting bids: ${deleteError.message}`);
          setSubmitting(false);
          return;
        }
      }

      // Upsert new/updated bids
      if (bidUpserts.length > 0) {
        const { error: upsertError } = await supabase
          .from('bids')
          .upsert(bidUpserts, {
            onConflict: 'auction_id,team_id,movie_id',
          });

        if (upsertError) {
          console.error('Failed to save bids:', upsertError);
          alert(`Error saving bids: ${upsertError.message}`);
          setSubmitting(false);
          return;
        }

        console.log(`Successfully saved ${bidUpserts.length} bids`);
      }

      // Update saved state
      setSavedBids(new Map(bids));
      setSavedPriorities(new Map(priorities));
      setSubmitting(false);
      setSubmitSuccess(true);
      setTimeout(() => setSubmitSuccess(false), 3000);
    } catch (error) {
      console.error('Submit error:', error);
      alert(`Error submitting bids: ${error instanceof Error ? error.message : 'Unknown error'}`);
      setSubmitting(false);
    }
  };

  // Unsubmit all bids
  const unsubmitAllBids = async () => {
    if (!team || !auctionId) return;

    setSubmitting(true);

    // Delete all bids for this auction and team
    await supabase
      .from('bids')
      .delete()
      .eq('auction_id', auctionId)
      .eq('team_id', team.id);

    // Clear local state
    setBids(new Map());
    setSavedBids(new Map());
    setPriorities(new Map());
    setSavedPriorities(new Map());
    setSubmitting(false);
    setSubmitSuccess(false);
  };

  // Bid $1 on all movies that don't have a bid
  const bidOneDollarOnAll = () => {
    setBids((prev) => {
      const next = new Map(prev);
      movies.forEach((movie) => {
        if (!next.has(movie.id) || next.get(movie.id) === 0) {
          next.set(movie.id, 1);
        }
      });
      return next;
    });
    setSubmitSuccess(false);
  };

  // Count movies without bids (for button text)
  const moviesWithoutBids = movies.filter(
    (movie) => !bids.has(movie.id) || bids.get(movie.id) === 0
  ).length;

  if (loading || !auction) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="h-8 w-8 text-purple-600 animate-spin" />
      </div>
    );
  }

  const totalBids = Array.from(bids.values()).reduce((sum, b) => sum + b, 0);
  // Calculate max spend: sum of top 2 highest bids (since you can only win 2 movies per auction)
  const sortedBids = Array.from(bids.values()).filter((b) => b > 0).sort((a, b) => b - a);
  const maxSpend = sortedBids.slice(0, 2).reduce((sum, b) => sum + b, 0);
  const isOverBudget = maxSpend > (team?.budget_remaining || 0);
  const nonZeroBidCount = sortedBids.length;
  const minRequiredBids = teamCount * 2;
  const hasEnoughBids = nonZeroBidCount >= minRequiredBids;

  // Calculate remaining auctions and movies needed for the season
  const calculateRemainingMovies = () => {
    if (!auction || !seasonEndMonth || !seasonEndYear) return null;

    const currentMonth = auction.for_month;
    const currentYear = auction.for_year;

    // Calculate months remaining (including current auction)
    const currentMonthsFromEpoch = currentYear * 12 + currentMonth;
    const endMonthsFromEpoch = seasonEndYear * 12 + seasonEndMonth;
    const remainingAuctions = Math.max(0, endMonthsFromEpoch - currentMonthsFromEpoch + 1);

    return {
      remainingAuctions,
      remainingMovies: remainingAuctions * 2,
    };
  };

  const seasonProgress = calculateRemainingMovies();

  // On the final auction of the season there's nothing to save budget for, so
  // teams can bid above what their top-2 wins would cost. Any wins past their
  // budget just push budget_remaining negative, which doesn't matter after
  // the season ends.
  const isLastAuction = seasonProgress?.remainingAuctions === 1;
  const budgetBlocksSubmit = isOverBudget && !isLastAuction;

  // Show results if resolved
  if (auction.status === 'resolved' && results) {
    return (
      <>
        <Link
          href="/auction"
          className="inline-flex items-center gap-1 text-sm text-gray-600 hover:text-gray-900 mb-4"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Auctions
        </Link>

        <Header
          title={`${getMonthName(auction.for_month)} ${auction.for_year} Results`}
          subtitle="Auction has been resolved"
        />

        {/* Summary */}
        <Card className="mb-8">
          <CardContent className="p-6">
            <h3 className="font-semibold text-gray-900 mb-4">Your Results</h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="bg-green-50 rounded-lg p-4 text-center">
                <div className="text-2xl font-bold text-green-600">
                  {results.filter((r) => r.status === 'won').length}
                </div>
                <div className="text-sm text-green-700">Movies Won</div>
              </div>
              <div className="bg-red-50 rounded-lg p-4 text-center">
                <div className="text-2xl font-bold text-red-600">
                  {results.filter((r) => r.status === 'outbid').length}
                </div>
                <div className="text-sm text-red-700">Outbid</div>
              </div>
              <div className="bg-purple-50 rounded-lg p-4 text-center">
                <div className="text-2xl font-bold text-purple-600">
                  {formatCurrency(
                    results
                      .filter((r) => r.status === 'won')
                      .reduce((sum, r) => sum + r.winning_bid, 0)
                  )}
                </div>
                <div className="text-sm text-purple-700">Total Spent</div>
              </div>
              <div className="bg-gray-50 rounded-lg p-4 text-center">
                <div className="text-2xl font-bold text-gray-600">
                  {results.filter((r) => r.status === 'no_bid').length}
                </div>
                <div className="text-sm text-gray-700">No Bid</div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* View Toggle */}
        <div className="flex items-center gap-2 mb-4">
          <button
            onClick={() => setResultsView('by-movie')}
            className={cn(
              "flex items-center gap-2 px-4 py-2 rounded-lg font-medium text-sm transition-colors",
              resultsView === 'by-movie'
                ? "bg-purple-600 text-white"
                : "bg-gray-100 text-gray-700 hover:bg-gray-200"
            )}
          >
            <Film className="h-4 w-4" />
            By Movie
          </button>
          <button
            onClick={() => setResultsView('by-team')}
            className={cn(
              "flex items-center gap-2 px-4 py-2 rounded-lg font-medium text-sm transition-colors",
              resultsView === 'by-team'
                ? "bg-purple-600 text-white"
                : "bg-gray-100 text-gray-700 hover:bg-gray-200"
            )}
          >
            <Users className="h-4 w-4" />
            By Team
          </button>
        </div>

        {/* Results Table - By Movie View */}
        {resultsView === 'by-movie' && (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-gray-200 bg-gray-50">
                    <th className="w-10 p-4"></th>
                    <th className="text-left p-4 font-semibold text-gray-900">Movie</th>
                    <th className="text-left p-4 font-semibold text-gray-900 hidden sm:table-cell">Type</th>
                    <th className="text-left p-4 font-semibold text-gray-900">Winner</th>
                    <th className="text-right p-4 font-semibold text-gray-900">Winning Bid</th>
                    <th className="text-right p-4 font-semibold text-gray-900">Your Bid</th>
                    <th className="text-center p-4 font-semibold text-gray-900">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((result) => {
                    const releaseType = result.movie.release_type as ReleaseType;
                    const isExpanded = expandedBids.has(result.movie.id);
                    const toggleExpand = () => {
                      setExpandedBids((prev) => {
                        const next = new Set(prev);
                        if (next.has(result.movie.id)) {
                          next.delete(result.movie.id);
                        } else {
                          next.add(result.movie.id);
                        }
                        return next;
                      });
                    };
                    return (
                    <Fragment key={result.movie.id}>
                      <tr className={cn(
                        "border-b border-gray-100 cursor-pointer hover:bg-gray-50 transition-colors",
                        isExpanded && "bg-purple-50/50"
                      )} onClick={toggleExpand}>
                        <td className="p-4">
                          <button
                            className="p-1 text-gray-400 hover:text-gray-600 transition-colors"
                            onClick={(e) => { e.stopPropagation(); toggleExpand(); }}
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-4 w-4" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            )}
                          </button>
                        </td>
                        <td className="p-4">
                          <div className="flex items-center gap-3">
                            {result.movie.poster_url ? (
                              <img
                                src={result.movie.poster_url}
                                alt={result.movie.title}
                                className="w-10 h-15 object-cover rounded"
                              />
                            ) : (
                              <div className="w-10 h-15 bg-gray-200 rounded flex items-center justify-center">
                                <Film className="h-4 w-4 text-gray-400" />
                              </div>
                            )}
                            <div>
                              <Link
                                href={`/movies/${result.movie.id}`}
                                className="font-medium text-gray-900 hover:text-purple-600"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {result.movie.title}
                              </Link>
                              {result.all_bids?.length > 0 && (
                                <div className="text-xs text-gray-500 flex items-center gap-1 mt-0.5">
                                  <Users className="h-3 w-3" />
                                  {result.all_bids.length} bid{result.all_bids.length !== 1 ? 's' : ''}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="p-4 hidden sm:table-cell">
                          <Badge
                            variant={
                              releaseType === 'wide' ? 'green' :
                              releaseType === 'limited' ? 'purple' :
                              releaseType === 'streaming' ? 'default' : 'gray'
                            }
                          >
                            {releaseType === 'wide' ? 'Wide' :
                             releaseType === 'limited' ? 'Limited' :
                             releaseType === 'streaming' ? 'Streaming' : '?'}
                          </Badge>
                        </td>
                        <td className="p-4">
                          {result.winner ? (
                            <Link
                              href={`/teams/${result.winner.id}`}
                              className="text-gray-700 hover:text-purple-600"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {result.winner.name}
                            </Link>
                          ) : (
                            <span className="text-gray-400">Unowned</span>
                          )}
                        </td>
                        <td className="p-4 text-right font-medium">
                          {result.winning_bid > 0 ? formatCurrency(result.winning_bid) : '-'}
                        </td>
                        <td className="p-4 text-right">
                          {result.your_bid !== null ? formatCurrency(result.your_bid) : '-'}
                        </td>
                        <td className="p-4 text-center">
                          {result.status === 'won' && (
                            <Badge variant="green">Won</Badge>
                          )}
                          {result.status === 'outbid' && (
                            <Badge variant="red">Outbid</Badge>
                          )}
                          {result.status === 'unowned' && (
                            <Badge variant="gray">Unowned</Badge>
                          )}
                          {result.status === 'no_bid' && (
                            <Badge variant="gray">No Bid</Badge>
                          )}
                        </td>
                      </tr>
                      {/* Expanded bid details row */}
                      {isExpanded && (
                        <tr key={`${result.movie.id}-bids`} className="bg-purple-50/30">
                          <td colSpan={7} className="px-4 pb-4 pt-0">
                            <div className="ml-10 bg-white rounded-lg border border-purple-200 p-4">
                              <h4 className="text-sm font-semibold text-gray-900 mb-3 flex items-center gap-2">
                                <Users className="h-4 w-4 text-purple-600" />
                                All Bids ({result.all_bids?.length || 0})
                              </h4>
                              {result.all_bids?.length > 0 ? (
                                <div className="space-y-2">
                                  {result.all_bids.map((bid: any, index: number) => (
                                    <div
                                      key={bid.team_id}
                                      className={cn(
                                        "flex items-center justify-between py-2 px-3 rounded-lg text-sm",
                                        index === 0 && result.winner
                                          ? "bg-green-50 border border-green-200"
                                          : "bg-gray-50"
                                      )}
                                    >
                                      <div className="flex items-center gap-3">
                                        <span className="w-6 h-6 rounded-full bg-purple-100 text-purple-700 text-xs font-medium flex items-center justify-center">
                                          {index + 1}
                                        </span>
                                        <span className={cn(
                                          "font-medium",
                                          index === 0 && result.winner ? "text-green-700" : "text-gray-700"
                                        )}>
                                          {bid.team_name}
                                        </span>
                                        {index === 0 && result.winner && (
                                          <Trophy className="h-4 w-4 text-green-600" />
                                        )}
                                      </div>
                                      <div className="flex items-center gap-4">
                                        {bid.priority !== null && bid.priority !== undefined && (
                                          <span className="text-xs text-gray-500 bg-gray-100 px-2 py-0.5 rounded">
                                            Priority: {bid.priority + 1}
                                          </span>
                                        )}
                                        <span className={cn(
                                          "font-semibold",
                                          index === 0 && result.winner ? "text-green-700" : "text-gray-900"
                                        )}>
                                          {formatCurrency(bid.amount)}
                                        </span>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <p className="text-sm text-gray-500 italic">No bids were placed on this movie</p>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );})}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
        )}

        {/* Results Table - By Team View */}
        {resultsView === 'by-team' && (
          <TeamBidsView
            results={results}
            expandedTeams={expandedTeams}
            setExpandedTeams={setExpandedTeams}
            currentTeamId={currentTeam?.id}
          />
        )}
      </>
    );
  }

  // Show bid form if auction is open
  return (
    <>
      <Link
        href="/auction"
        className="inline-flex items-center gap-1 text-sm text-gray-600 hover:text-gray-900 mb-4"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Auctions
      </Link>

      <Header
        title={`${getMonthName(auction.for_month)} ${auction.for_year} Auction`}
        subtitle={
          auction.status === 'open'
            ? `Closes ${formatDate(auction.closes_at)}`
            : auction.status === 'upcoming'
              ? `Opens ${formatDate(auction.opens_at)}`
              : 'Processing results...'
        }
      />

      {auction.status === 'open' && (
        <>
          {/* Mobile Compact Widgets - Top of page */}
          <div className="lg:hidden space-y-3 mb-4">
            {/* Countdown + Budget Row */}
            <div className="bg-gradient-to-r from-purple-600 to-purple-700 rounded-lg p-3 flex items-center justify-between">
              <AuctionCountdown
                targetDate={auction.closes_at}
                label="Closes in"
                compact
              />
              <BudgetTracker
                totalBudget={team?.budget_remaining || 0}
                totalBids={maxSpend}
                compact
                className="text-white [&_span]:text-white/80 [&_.text-gray-500]:text-white/70"
              />
            </div>

            {/* Compact Stats Row */}
            <div className="bg-white rounded-lg border border-gray-200 p-3 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-3">
                <div className={cn(
                  "flex items-center gap-1",
                  hasEnoughBids ? "text-green-600" : "text-red-600"
                )}>
                  <span className="font-medium">Bids:</span>
                  <span className="font-bold">{nonZeroBidCount}/{minRequiredBids}</span>
                </div>
                {seasonProgress && (
                  <>
                    <div className="h-3 w-px bg-gray-300" />
                    <div className="text-gray-600">
                      <span className="font-medium">{seasonProgress.remainingAuctions}</span> auctions left
                    </div>
                    <div className="h-3 w-px bg-gray-300" />
                    <div className="text-gray-600">
                      Avg: <span className="font-medium text-amber-600">
                        {formatCurrency(Math.floor(Math.max(0, (team?.budget_remaining || 0) - maxSpend) / (seasonProgress.remainingMovies || 1)))}
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="lg:grid lg:grid-cols-3 lg:gap-8">
            {/* Bid Form */}
            <div className="lg:col-span-2 space-y-3 sm:space-y-4">
              {/* Submit Button */}
              <div className="sticky top-2 sm:top-4 z-10 bg-white/95 backdrop-blur border border-gray-200 rounded-lg sm:rounded-xl p-2.5 sm:p-4 shadow-lg">
                <div className="flex items-center justify-between gap-2 sm:gap-4">
                  <div className="text-xs sm:text-sm min-w-0 flex-shrink">
                    {!hasEnoughBids ? (
                      <span className="text-red-600 flex items-center gap-1 sm:gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 sm:h-4 sm:w-4 flex-shrink-0" />
                        <span className="truncate">Need {minRequiredBids - nonZeroBidCount} more</span>
                      </span>
                    ) : hasUnsavedChanges() ? (
                      <span className="text-amber-600 flex items-center gap-1 sm:gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 sm:h-4 sm:w-4 flex-shrink-0" />
                        <span className="hidden sm:inline">You have unsaved changes</span>
                        <span className="sm:hidden">Unsaved</span>
                      </span>
                    ) : submitSuccess ? (
                      <span className="text-green-600 flex items-center gap-1 sm:gap-1.5">
                        <Check className="h-3.5 w-3.5 sm:h-4 sm:w-4 flex-shrink-0" />
                        <span className="hidden sm:inline">Bids submitted!</span>
                        <span className="sm:hidden">Saved</span>
                      </span>
                    ) : (
                      <span className="text-gray-500">
                        <span className="hidden sm:inline">{nonZeroBidCount} movie{nonZeroBidCount !== 1 ? 's' : ''} • </span>
                        {formatCurrency(maxSpend)} max
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
                    <button
                      onClick={() => setShowTmdbBrowser(!showTmdbBrowser)}
                      className={cn(
                        "flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 sm:py-2.5 rounded-lg font-medium transition-colors text-xs sm:text-sm",
                        showTmdbBrowser
                          ? "bg-purple-100 text-purple-700 border border-purple-300"
                          : "border border-gray-200 text-gray-600 hover:bg-gray-50"
                      )}
                      title="Add movies from TMDB that weren't included by the commissioner"
                    >
                      <Globe className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                      <span className="hidden sm:inline">{movies.length > 0 ? 'Add More' : 'Add Movies'}</span>
                      {userAddedCount < MAX_USER_ADDITIONS && (
                        <Badge variant="purple" className="ml-1 text-xs">
                          {MAX_USER_ADDITIONS - userAddedCount}
                        </Badge>
                      )}
                    </button>
                    {moviesWithoutBids > 0 && (
                      <button
                        onClick={bidOneDollarOnAll}
                        className="flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 sm:py-2.5 rounded-lg font-medium transition-colors border border-green-200 text-green-600 hover:bg-green-50 text-xs sm:text-sm"
                        title={`Place $1 bid on all ${moviesWithoutBids} movies without bids`}
                      >
                        <DollarSign className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                        <span className="hidden sm:inline">$1 on All</span>
                        <span className="sm:hidden">$1</span>
                        <Badge variant="green" className="ml-1 text-xs">
                          {moviesWithoutBids}
                        </Badge>
                      </button>
                    )}
                    {savedBids.size > 0 && (
                      <button
                        onClick={unsubmitAllBids}
                        disabled={submitting}
                        className="flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 sm:py-2.5 rounded-lg font-medium transition-colors border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-50 text-xs sm:text-sm"
                      >
                        <Trash2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                        <span className="hidden sm:inline">Unsubmit All</span>
                      </button>
                    )}
                    <button
                      onClick={submitBids}
                      disabled={submitting || budgetBlocksSubmit || !hasEnoughBids || !hasUnsavedChanges()}
                      className={cn(
                        "flex items-center gap-1.5 sm:gap-2 px-3 sm:px-6 py-2 sm:py-2.5 rounded-lg font-medium transition-colors text-xs sm:text-sm",
                        budgetBlocksSubmit
                          ? "bg-red-100 text-red-700 cursor-not-allowed"
                          : !hasEnoughBids
                            ? "bg-red-100 text-red-700 cursor-not-allowed"
                            : hasUnsavedChanges()
                              ? "bg-purple-600 text-white hover:bg-purple-700"
                              : "bg-gray-100 text-gray-400 cursor-not-allowed"
                      )}
                    >
                      {submitting ? (
                        <Loader2 className="h-3.5 w-3.5 sm:h-4 sm:w-4 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                      )}
                      <span className="hidden sm:inline">
                        {submitting ? 'Submitting...' : budgetBlocksSubmit ? 'Over Budget!' : !hasEnoughBids ? `Need ${minRequiredBids - nonZeroBidCount} More` : isOverBudget ? 'Submit (Over Budget — Final Auction)' : 'Submit Bids'}
                      </span>
                      <span className="sm:hidden">
                        {submitting ? '...' : budgetBlocksSubmit ? 'Over!' : 'Submit'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>

              {/* TMDB Browser */}
              {showTmdbBrowser && auction && (
                <AuctionTmdbBrowser
                  auctionId={auctionId}
                  forMonth={auction.for_month}
                  forYear={auction.for_year}
                  existingTmdbIds={existingTmdbIds}
                  userAddedCount={userAddedCount}
                  maxUserAdditions={MAX_USER_ADDITIONS}
                  onMovieAdded={reloadMovies}
                  onClose={() => setShowTmdbBrowser(false)}
                />
              )}

              {/* Mobile Priority Manager Toggle + Panel */}
              {nonZeroBidCount > 2 && (
                <div className="lg:hidden">
                  <button
                    onClick={() => setShowMobilePriority(!showMobilePriority)}
                    className={cn(
                      "w-full flex items-center justify-between gap-2 px-4 py-3 rounded-lg font-medium transition-colors text-sm",
                      showMobilePriority
                        ? "bg-purple-100 text-purple-700 border border-purple-300"
                        : "bg-white border border-gray-200 text-gray-700 hover:bg-gray-50"
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <ListOrdered className="h-4 w-4" />
                      <span>Set Bid Priority</span>
                    </div>
                    <Badge variant="purple">{nonZeroBidCount} bids</Badge>
                  </button>
                  {showMobilePriority && (
                    <div className="mt-2">
                      <BidPriorityManager
                        bids={bids}
                        priorities={priorities}
                        movies={movies}
                        onPrioritiesChange={setPriorities}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Empty state when no movies in auction */}
              {movies.length === 0 && !showTmdbBrowser && (
                <Card className="border-dashed border-2 border-gray-300">
                  <CardContent className="py-12 text-center">
                    <Film className="h-12 w-12 mx-auto mb-4 text-gray-400" />
                    <h3 className="text-lg font-medium text-gray-900 mb-2">
                      No movies in this auction yet
                    </h3>
                    <p className="text-gray-600 mb-6 max-w-md mx-auto">
                      The commissioner needs to add movies to this auction before bidding can begin.
                      You can also add up to {MAX_USER_ADDITIONS} movies from TMDB.
                    </p>
                    <button
                      onClick={() => setShowTmdbBrowser(true)}
                      className="inline-flex items-center gap-2 px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 transition-colors"
                    >
                      <Globe className="h-4 w-4" />
                      Browse Movies from TMDB
                    </button>
                  </CardContent>
                </Card>
              )}

              {movies.map((movie) => (
                <BidRow
                  key={movie.id}
                  movie={movie}
                  bidAmount={bids.get(movie.id) || 0}
                  savedAmount={savedBids.get(movie.id) || 0}
                  maxBid={team?.budget_remaining || 0}
                  onBidChange={handleBidChange}
                  onClearBid={handleClearBid}
                  isUserAdded={userAddedMovieIds.has(movie.id)}
                />
              ))}
            </div>

            {/* Sidebar - Desktop Only */}
            <div className="hidden lg:block space-y-6">
              <AuctionCountdown
                targetDate={auction.closes_at}
                label="Auction closes in"
              />

              <BudgetTracker
                totalBudget={team?.budget_remaining || 0}
                totalBids={maxSpend}
              />

              {/* Bid Priority Manager */}
              {nonZeroBidCount > 0 && (
                <BidPriorityManager
                  bids={bids}
                  priorities={priorities}
                  movies={movies}
                  onPrioritiesChange={setPriorities}
                />
              )}

              {/* Minimum Bids Requirement */}
              <Card>
                <CardContent className="p-4">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm font-medium text-gray-700">Minimum Bids</span>
                    <span className={cn(
                      "text-sm font-semibold",
                      hasEnoughBids ? "text-green-600" : "text-red-600"
                    )}>
                      {nonZeroBidCount} / {minRequiredBids}
                    </span>
                  </div>
                  <div className="w-full bg-gray-200 rounded-full h-2">
                    <div
                      className={cn(
                        "h-2 rounded-full transition-all",
                        hasEnoughBids ? "bg-green-500" : "bg-red-500"
                      )}
                      style={{ width: `${Math.min(100, (nonZeroBidCount / minRequiredBids) * 100)}%` }}
                    />
                  </div>
                  <p className="text-xs text-gray-500 mt-2">
                    You must bid on at least {minRequiredBids} movies ({teamCount} teams x 2)
                  </p>
                </CardContent>
              </Card>

              {/* Season Progress */}
              {seasonProgress && seasonEndMonth && seasonEndYear && (
                <Card>
                  <CardContent className="p-4">
                    <div className="text-sm font-medium text-gray-700 mb-3">Season Progress</div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="bg-purple-50 rounded-lg p-3 text-center">
                        <div className="text-2xl font-bold text-purple-600">{seasonProgress.remainingAuctions}</div>
                        <div className="text-xs text-purple-700">Auctions Left</div>
                      </div>
                      <div className="bg-blue-50 rounded-lg p-3 text-center">
                        <div className="text-2xl font-bold text-blue-600">{seasonProgress.remainingMovies}</div>
                        <div className="text-xs text-blue-700">Movies to Pick</div>
                      </div>
                    </div>

                    {/* Budget Strategy Helper */}
                    {seasonProgress.remainingMovies > 0 && (
                      <div className="mt-4 pt-4 border-t border-gray-200">
                        <div className="text-xs font-medium text-gray-600 mb-2">Budget Strategy</div>
                        <div className="grid grid-cols-2 gap-3">
                          <div className="bg-green-50 rounded-lg p-3 text-center">
                            <div className="text-lg font-bold text-green-600">
                              {formatCurrency(Math.max(0, (team?.budget_remaining || 0) - maxSpend))}
                            </div>
                            <div className="text-xs text-green-700">Max Bid</div>
                            <div className="text-xs text-green-600 opacity-75">all-in on one</div>
                          </div>
                          <div className="bg-amber-50 rounded-lg p-3 text-center">
                            <div className="text-lg font-bold text-amber-600">
                              {formatCurrency(Math.floor(Math.max(0, (team?.budget_remaining || 0) - maxSpend) / seasonProgress.remainingMovies))}
                            </div>
                            <div className="text-xs text-amber-700">Avg Bid</div>
                            <div className="text-xs text-amber-600 opacity-75">spread evenly</div>
                          </div>
                        </div>
                      </div>
                    )}

                    <p className="text-xs text-gray-500 mt-3">
                      Season ends {MONTH_NAMES[seasonEndMonth]} {seasonEndYear}
                    </p>
                  </CardContent>
                </Card>
              )}
            </div>
          </div>
        </>
      )}

      {auction.status === 'upcoming' && (
        <Card>
          <CardContent className="py-12 text-center">
            <Film className="h-12 w-12 mx-auto mb-4 text-gray-400" />
            <p className="text-gray-600">
              This auction hasn&apos;t started yet. Check back when it opens.
            </p>
          </CardContent>
        </Card>
      )}

      {auction.status === 'closed' && (
        <Card>
          <CardContent className="py-12 text-center">
            <Loader2 className="h-12 w-12 mx-auto mb-4 text-purple-600 animate-spin" />
            <p className="text-gray-600">
              The auction has closed and results are being processed...
            </p>
          </CardContent>
        </Card>
      )}
    </>
  );
}

function BidRow({
  movie,
  bidAmount,
  savedAmount,
  maxBid,
  onBidChange,
  onClearBid,
  isUserAdded = false,
}: {
  movie: Movie;
  bidAmount: number;
  savedAmount: number;
  maxBid: number;
  onBidChange: (movieId: string, amount: number) => void;
  onClearBid: (movieId: string) => void;
  isUserAdded?: boolean;
}) {
  const [value, setValue] = useState(bidAmount > 0 ? bidAmount.toString() : '');

  // Sync value when bidAmount changes from parent (e.g., on load)
  useEffect(() => {
    setValue(bidAmount > 0 ? bidAmount.toString() : '');
  }, [bidAmount]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newValue = e.target.value;
    setValue(newValue);

    const numValue = parseInt(newValue) || 0;
    if (numValue >= 0) {
      onBidChange(movie.id, numValue);
    }
  };

  const isUnsaved = bidAmount !== savedAmount;
  const releaseType = movie.release_type as ReleaseType;

  return (
    <div className={cn(
      "flex items-center gap-3 sm:gap-4 bg-white rounded-lg border p-3 sm:p-4 transition-colors",
      isUnsaved ? "border-amber-300 bg-amber-50/50" : "border-gray-200"
    )}>
      {/* Movie Info */}
      <div className="w-10 h-15 sm:w-12 sm:h-18 bg-gray-200 rounded flex-shrink-0 overflow-hidden">
        {movie.poster_url ? (
          <img
            src={movie.poster_url}
            alt={movie.title}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <Film className="h-5 w-5 sm:h-6 sm:w-6 text-gray-400" />
          </div>
        )}
      </div>

      <div className="flex-1 min-w-0">
        <Link
          href={`/movies/${movie.id}`}
          className="font-medium text-gray-900 truncate block hover:text-purple-600 text-sm sm:text-base"
        >
          {movie.title}
        </Link>
        <div className="flex items-center gap-2 flex-wrap">
          <Badge
            variant={
              releaseType === 'wide' ? 'green' :
              releaseType === 'limited' ? 'purple' :
              releaseType === 'streaming' ? 'default' : 'gray'
            }
          >
            {releaseType === 'wide' ? 'Wide' :
             releaseType === 'limited' ? 'Limited' :
             releaseType === 'streaming' ? 'Streaming' : '?'}
          </Badge>
          {isUserAdded && (
            <Badge variant="default" className="bg-blue-100 text-blue-700 border-blue-200">
              <User className="h-3 w-3 mr-1" />
              Added
            </Badge>
          )}
          <span className="text-xs sm:text-sm text-gray-500">
            Score: {formatScore(movie.calculated_score)}
          </span>
        </div>
      </div>

      {/* Bid Input */}
      <div className="flex items-center gap-1.5 sm:gap-2">
        <div className="relative">
          <span className="absolute left-2 sm:left-3 top-1/2 -translate-y-1/2 text-gray-500 text-sm">$</span>
          <input
            type="number"
            min="0"
            step="1"
            value={value}
            onChange={handleChange}
            placeholder="0"
            className={cn(
              "w-20 sm:w-24 pl-5 sm:pl-7 pr-2 sm:pr-3 py-2 border rounded-lg text-right focus:outline-none focus:ring-2 focus:ring-purple-500 text-sm sm:text-base",
              isUnsaved ? "border-amber-400" : "border-gray-300"
            )}
          />
        </div>

        {/* Status Indicator */}
        <div className="w-5 sm:w-6 flex-shrink-0" title={isUnsaved ? "Unsaved" : savedAmount > 0 ? "Saved" : ""}>
          {isUnsaved && (
            <div className="w-2 h-2 rounded-full bg-amber-400" />
          )}
          {!isUnsaved && savedAmount > 0 && (
            <Check className="h-4 w-4 text-green-500" />
          )}
        </div>

        {/* Clear Button */}
        {(bidAmount > 0 || savedAmount > 0) && (
          <button
            onClick={() => {
              setValue('');
              onClearBid(movie.id);
            }}
            className="w-6 h-6 flex items-center justify-center text-gray-400 hover:text-red-500 hover:bg-red-50 rounded transition-colors"
            title="Clear bid"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}

// Team-centric view of auction results
function TeamBidsView({
  results,
  expandedTeams,
  setExpandedTeams,
  currentTeamId,
}: {
  results: any[];
  expandedTeams: Set<string>;
  setExpandedTeams: React.Dispatch<React.SetStateAction<Set<string>>>;
  currentTeamId?: string;
}) {
  // Build team-centric data from results
  const teamData = useMemo(() => {
    const teams = new Map<string, {
      id: string;
      name: string;
      bids: Array<{
        movie: Movie;
        amount: number;
        priority: number | null;
        won: boolean;
        winningBid: number;
      }>;
      moviesWon: number;
      totalSpent: number;
      totalBid: number;
    }>();

    // Process each result to build team data
    results.forEach((result) => {
      // Process all bids for this movie
      result.all_bids?.forEach((bid: any) => {
        if (!teams.has(bid.team_id)) {
          teams.set(bid.team_id, {
            id: bid.team_id,
            name: bid.team_name,
            bids: [],
            moviesWon: 0,
            totalSpent: 0,
            totalBid: 0,
          });
        }

        const teamEntry = teams.get(bid.team_id)!;
        const won = result.winner?.id === bid.team_id;

        teamEntry.bids.push({
          movie: result.movie,
          amount: bid.amount,
          priority: bid.priority,
          won,
          winningBid: result.winning_bid,
        });

        teamEntry.totalBid += bid.amount;
        if (won) {
          teamEntry.moviesWon++;
          teamEntry.totalSpent += result.winning_bid;
        }
      });
    });

    // Sort bids by priority for each team
    teams.forEach((team) => {
      team.bids.sort((a, b) => {
        // Won movies first
        if (a.won !== b.won) return a.won ? -1 : 1;
        // Then by priority (lower is higher priority)
        const aPriority = a.priority ?? Infinity;
        const bPriority = b.priority ?? Infinity;
        if (aPriority !== bPriority) return aPriority - bPriority;
        // Then by amount (higher first)
        return b.amount - a.amount;
      });
    });

    // Convert to array and sort by movies won, then total spent
    return Array.from(teams.values()).sort((a, b) => {
      if (b.moviesWon !== a.moviesWon) return b.moviesWon - a.moviesWon;
      return b.totalSpent - a.totalSpent;
    });
  }, [results]);

  const toggleTeam = (teamId: string) => {
    setExpandedTeams((prev) => {
      const next = new Set(prev);
      if (next.has(teamId)) {
        next.delete(teamId);
      } else {
        next.add(teamId);
      }
      return next;
    });
  };

  return (
    <Card>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50">
                <th className="w-10 p-4"></th>
                <th className="text-left p-4 font-semibold text-gray-900">Team</th>
                <th className="text-center p-4 font-semibold text-gray-900">Bids Placed</th>
                <th className="text-center p-4 font-semibold text-gray-900">Movies Won</th>
                <th className="text-right p-4 font-semibold text-gray-900">Total Bid</th>
                <th className="text-right p-4 font-semibold text-gray-900">Total Spent</th>
              </tr>
            </thead>
            <tbody>
              {teamData.map((team) => {
                const isExpanded = expandedTeams.has(team.id);
                const isCurrentTeam = team.id === currentTeamId;
                return (
                  <Fragment key={team.id}>
                    <tr
                      className={cn(
                        "border-b border-gray-100 cursor-pointer hover:bg-gray-50 transition-colors",
                        isExpanded && "bg-purple-50/50",
                        isCurrentTeam && "bg-purple-50/30"
                      )}
                      onClick={() => toggleTeam(team.id)}
                    >
                      <td className="p-4">
                        <button
                          className="p-1 text-gray-400 hover:text-gray-600 transition-colors"
                          onClick={(e) => { e.stopPropagation(); toggleTeam(team.id); }}
                        >
                          {isExpanded ? (
                            <ChevronDown className="h-4 w-4" />
                          ) : (
                            <ChevronRight className="h-4 w-4" />
                          )}
                        </button>
                      </td>
                      <td className="p-4">
                        <div className="flex items-center gap-2">
                          <Link
                            href={`/teams/${team.id}`}
                            className="font-medium text-gray-900 hover:text-purple-600"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {team.name}
                          </Link>
                          {isCurrentTeam && (
                            <Badge variant="purple" className="text-xs">You</Badge>
                          )}
                        </div>
                      </td>
                      <td className="p-4 text-center">
                        <span className="font-medium text-gray-700">{team.bids.length}</span>
                      </td>
                      <td className="p-4 text-center">
                        <span className={cn(
                          "font-medium",
                          team.moviesWon > 0 ? "text-green-600" : "text-gray-500"
                        )}>
                          {team.moviesWon}
                        </span>
                      </td>
                      <td className="p-4 text-right">
                        <span className="text-gray-600">{formatCurrency(team.totalBid)}</span>
                      </td>
                      <td className="p-4 text-right">
                        <span className="font-medium text-purple-600">{formatCurrency(team.totalSpent)}</span>
                      </td>
                    </tr>
                    {/* Expanded bid details */}
                    {isExpanded && (
                      <tr key={`${team.id}-bids`} className="bg-purple-50/30">
                        <td colSpan={6} className="px-4 pb-4 pt-0">
                          <div className="ml-10 bg-white rounded-lg border border-purple-200 p-4">
                            <h4 className="text-sm font-semibold text-gray-900 mb-3 flex items-center gap-2">
                              <ListOrdered className="h-4 w-4 text-purple-600" />
                              {team.name}&apos;s Bids ({team.bids.length})
                            </h4>
                            <div className="space-y-2">
                              {team.bids.map((bid, index) => (
                                <div
                                  key={bid.movie.id}
                                  className={cn(
                                    "flex items-center justify-between py-2 px-3 rounded-lg text-sm",
                                    bid.won
                                      ? "bg-green-50 border border-green-200"
                                      : "bg-gray-50"
                                  )}
                                >
                                  <div className="flex items-center gap-3">
                                    {bid.priority !== null && bid.priority !== undefined ? (
                                      <span className="w-6 h-6 rounded-full bg-purple-100 text-purple-700 text-xs font-medium flex items-center justify-center">
                                        {bid.priority + 1}
                                      </span>
                                    ) : (
                                      <span className="w-6 h-6 rounded-full bg-gray-100 text-gray-500 text-xs font-medium flex items-center justify-center">
                                        -
                                      </span>
                                    )}
                                    {bid.movie.poster_url ? (
                                      <img
                                        src={bid.movie.poster_url}
                                        alt={bid.movie.title}
                                        className="w-8 h-12 object-cover rounded"
                                      />
                                    ) : (
                                      <div className="w-8 h-12 bg-gray-200 rounded flex items-center justify-center">
                                        <Film className="h-3 w-3 text-gray-400" />
                                      </div>
                                    )}
                                    <div>
                                      <Link
                                        href={`/movies/${bid.movie.id}`}
                                        className={cn(
                                          "font-medium hover:text-purple-600",
                                          bid.won ? "text-green-700" : "text-gray-700"
                                        )}
                                      >
                                        {bid.movie.title}
                                      </Link>
                                      {bid.won && (
                                        <div className="flex items-center gap-1 text-xs text-green-600">
                                          <Trophy className="h-3 w-3" />
                                          Won
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-4 text-right">
                                    <div>
                                      <div className={cn(
                                        "font-semibold",
                                        bid.won ? "text-green-700" : "text-gray-900"
                                      )}>
                                        {formatCurrency(bid.amount)}
                                      </div>
                                      {!bid.won && bid.winningBid > 0 && (
                                        <div className="text-xs text-gray-500">
                                          Won at {formatCurrency(bid.winningBid)}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
