/**
 * Design tokens extracted from the ProjectOS MVP prototype.
 * These values define the visual system for the application.
 */

export const colors = {
  // Backgrounds
  bg: '#080d18',
  sidebar: '#0e1421',
  topbar: '#0c1220',
  panel: '#121a29',
  card: '#182236',
  stat: '#131c2d',
  projectCard: '#182236',
  modalOverlay: '#030711cb',
  modal: '#151f31',
  aiCard: '#28254c',
  decision: '#1a253a',
  message: '#202c40',
  messageSelf: '#302e58',
  task: '#182338',
  activityIcon: '#29264c',
  input: '#0d1523',
  promptChip: '#202a42',
  notice: '#1c2941',
  overviewBox: '#192338',
  
  // Borders
  border: '#26344a',
  borderLight: '#243044',
  borderStat: '#26354e',
  borderCard: '#2c3a53',
  borderPanel: '#27344a',
  borderTab: '#26344b',
  borderSidebar: '#263043',
  borderInput: '#34435d',
  borderModal: '#35445c',
  borderMessage: '#34425c',
  borderMessageSelf: '#504b88',
  borderTask: '#2b3951',
  borderDecision: '#8274f1',
  borderPromptChip: '#384561',
  borderNotice: '#344663',
  borderOverview: '#2f3d54',
  
  // Primary accent colors
  accent: '#8270ff',
  accentBtn: '#7868f9',
  accentBtnHover: '#8c7bff',
  accentBorder: '#8e7dff',
  accentMuted: '#9b8bff',
  accentLight: '#a29cff',
  accentPale: '#ae9eff',
  logomark: '#8270ff',
  
  // Text colors
  textPrimary: '#e9edf5',
  textWhite: '#fff',
  textMuted: '#8c9ab4',
  textSubtle: '#8f9eb8',
  textLabel: '#7e8aa4',
  textCrumb: '#7e8aa1',
  textLink: '#9b8bff',
  textPlaceholder: '#6f7d94',
  textProfile: '#dbe3f5',
  textAiOutput: '#cfdaee',
  textEmpty: '#8696b0',
  
  // Secondary button colors
  btnSecondary: '#172137',
  btnSecondaryText: '#cbd5ed',
  btnSecondaryBorder: '#32405c',
  btnSecondaryHover: '#27354d',
  
  // Ghost button colors
  btnGhost: 'transparent',
  btnGhostBorder: '#314059',
  btnGhostText: '#bac7e2',
  
  // Danger/error colors
  btnDanger: '#3d1f2c',
  btnDangerBorder: '#6b3347',
  errorBg: '#3d1f2c',
  errorBorder: '#743749',
  errorText: '#ffb9c6',
  
  // Tag/priority colors
  tagBg: '#29334c',
  tagText: '#b5c7e5',
  priorityHigh: '#4d2b3b',
  priorityHighText: '#ffacba',
  priorityMedium: '#403928',
  priorityMediumText: '#e5ce8c',
  priorityLow: '#253d38',
  priorityLowText: '#95ddca',
  
  // AI/special colors
  aiCardBorder: '#544b8b',
  aiText: '#dad0ff',
  pill: '#19243a',
  pillBorder: '#303d58',
  pillText: '#c3d4ff',
  
  // Other UI colors
  avatar: '#3f4784',
  focus: '#70aaff',
  progressFillStart: '#7c6af7',
  progressFillEnd: '#4bbac1',
  track: '#2b3750',
} as const;

export const spacing = {
  sidebarWidth: '252px',
  sidebarPadding: '22px 13px',
  topBarMinHeight: '76px',
  logomarkSize: '31px',
} as const;

export const borderRadius = {
  card: '14px',
  panel: '15px',
  modal: '17px',
  button: '9px',
  input: '9px',
  task: '10px',
  logomark: '10px',
  decision: '7px',
  bubble: '12px',
  aiCard: '12px',
  projectCard: '11px',
  activityIcon: '9px',
  tag: '5px',
  pill: '99px',
  promptChip: '20px',
} as const;

export const fontSize = {
  base: '14px',
  eyebrow: '11px',
  sectionLabel: '10px',
  heroTitle: '29px',
  statValue: '29px',
  panelTitle: '15px',
  logo: '20px',
} as const;

export const breakpoints = {
  mobile: '680px',
  tablet: '1050px',
} as const;

export const shadows = {
  logomark: '0 0 25px #7061f94a',
  button: '0 4px 17px #7163fb23',
  modal: '0 30px 80px #0008',
  notification: '0 10px 35px #0006',
} as const;

export const transitions = {
  default: '.15s',
} as const;

export const typography = {
  fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  letterSpacingTight: '-1.1px',
  letterSpacingEyebrow: '2px',
  letterSpacingLabel: '1.5px',
} as const;
