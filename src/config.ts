export const TUNING = Object.freeze({
  ARENA_W: 1200,
  ARENA_H: 760,
  NET_MAX_CARS: 4,
  /** Public FFA games: most cars (and people) in one game. */
  FFA_MAX_CARS: 8,
  CHAT_MAX: 80,
  /** One chat message per person per this many seconds. */
  CHAT_GAP_S: 1,
  /** A public game not refreshed for this long is ignored by matchmaking. */
  PUBLIC_STALE_S: 90,
  NET_SNAP_EVERY_TICKS: 1,
  /** Joiners draw other cars this far in the past at least; more when updates arrive in bursts. */
  NET_INTERP_DELAY_S: 0.05,
  NET_INTERP_MAX_S: 0.25,
  NET_EXTRAPOLATE_S: 0.1,
  NET_STALE_S: 2,
  NET_HOST_TIMEOUT_S: 10,
  NET_SNAP_DIST: 40,
  NET_SMOOTH_S: 0.1,
  NET_PREDICT_HISTORY_S: 0.5,
  NET_BROKER_TIMEOUT_S: 10,
  NET_JOIN_TIMEOUT_S: 15,
  NET_FALLBACK_AFTER_S: 7,
  /** How long to wait for the relay passwords (ice.json) before connecting without them. */
  NET_TURN_TIMEOUT_S: 3,
  /** Room server (server-hosted rooms): how long to wait for it before using player-hosted rooms. */
  NET_SERVER_TIMEOUT_S: 5,
  /** Room server: largest message a player may send (bytes); bigger ones are dropped. */
  NET_SERVER_MAX_FRAME: 1024,
  /** Room server: a public game reports its head count to matchmaking at least this often (s). */
  NET_SERVER_LISTING_S: 20,
  /** Room server: a player whose unsent data passes this many bytes (a stalled connection) is dropped. */
  NET_SERVER_MAX_BUFFER: 1_000_000,
  BASE_SPEED: 185,
  BOOST_MAX: 0.6,
  // Easier, sharper turning (user request 2026-11-27): turns hard from the first frame, grips
  // more, still drifts a little on a full hold. Was TURN 2.0→4.8, GRIP 9→2.5, HOLD_RAMP 0.5 s.
  TURN_MIN: 3.6,
  TURN_MAX: 4.4,
  GRIP_MAX: 14,
  GRIP_MIN: 9,
  HOLD_RAMP_S: 0.3,
  HOLD_DECAY_S: 0.25,
  GAP_EVERY_MIN: 1.0,
  GAP_EVERY_MAX: 1.6,
  GAP_LEN: 0.3,
  OWN_FRESH_S: 0.3,
  CELL: 2,
  TRAIL_STAMP_RADIUS: 0,
  NOSE_OFFSETS: Object.freeze([4, 5.5] as const),
  GRAZE_RADIUS: 13,
  GRAZE_SAMPLES: 10,
  GRAZE_CHARGE_PER_S: 2.4,
  WALL_GRAZE_FACTOR: 0,
  BOOST_DRAIN_PER_S: 0.45,
  HEAD_ON_DIST: 5,
  SHRINK_START_S: 18,
  SHRINK_DURATION_S: 30,
  SHRINK_TO: 0.5,
  SHRINK_WARN_S: 2,
  EDGE_ZONE: 60,
  END_DELAY_S: 0.8,
  GRAZE_OWN_FRESH_S: 0.6,
  SLOWMO_SCALE: 0.3,
  SLOWMO_S: 0.45,
  COUNTDOWN_S: 3,
  ROUND_END_PAUSE_S: 2.5,
} as const);

export const DT = 1 / 60;
