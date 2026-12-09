export function AuthIllustration() {
  return <svg className="auth-illustration" viewBox="0 0 486 279" fill="none" aria-hidden="true">
    <defs>
      <pattern id="auth-dots" width="17" height="17" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.25" fill="#6891D9" opacity=".45" /></pattern>
      <clipPath id="auth-main-tile"><rect x="45" y="47" width="263" height="188" rx="20" /></clipPath>
      <clipPath id="auth-top-tile"><rect x="323" y="35" width="125" height="101" rx="16" /></clipPath>
      <clipPath id="auth-bottom-tile"><rect x="323" y="148" width="125" height="101" rx="16" /></clipPath>
    </defs>
    <path d="M16 50A29 29 0 0 1 45 21h344M468 225v17a26 26 0 0 1-26 26H116" stroke="#7D9CD7" strokeOpacity=".37" />
    <path d="M5 207h90v69H5zM397 1h87v49h-87z" fill="url(#auth-dots)" />
    <rect x="45" y="47" width="263" height="188" rx="20" fill="#315487" />
    <g clipPath="url(#auth-main-tile)">
      <path d="M53 224C51 154 104 89 175 89c71 0 124 65 122 135v31H53v-31Z" fill="#4E78B8" />
      <path d="M77 230a99 99 0 0 1 198 0M102 229a74 74 0 0 1 148 0M128 230a48 48 0 0 1 96 0" stroke="#739AD5" strokeWidth="1.5" />
      <path d="M94 253c3-51 38-69 72-72h28c35 4 62 26 67 72H94Z" fill="#AFC8FA" />
      <path d="M159 175v-19h36v19l11 9-23 19-24-9-10-9 10-10Z" fill="#AA674F" />
      <path d="M145 128c-4-21 9-38 34-38 21 0 37 14 37 37l-7 23-62-2-2-20Z" fill="#20243D" />
      <path d="M150 131c5-6 8-14 8-19 13 8 28 7 39 1 2 8 6 12 13 17l-2 13c-2 19-14 32-30 32-16 0-29-14-31-32l-2-6 5-6Z" fill="#D08E6D" />
      <path d="M165 139h1m24 0h1m-17 13c3 2 6 2 9 0" stroke="#492938" strokeWidth="2.4" strokeLinecap="round" />
      <path d="m149 185 28 18 5 31m19-53-24 22-9 31" stroke="#678ECB" strokeWidth="2.1" strokeLinecap="round" />
      <path d="M69 67h21m-21 0v13m215-13h-21m21 0v13" stroke="#A6C7F5" strokeWidth="1.5" strokeLinecap="round" />
    </g>
    <rect x="45" y="47" width="263" height="188" rx="20" stroke="#A2C1F5" strokeWidth="2" />
    <rect x="323" y="35" width="125" height="101" rx="16" fill="#DBEBD6" />
    <g clipPath="url(#auth-top-tile)">
      <circle cx="391" cy="103" r="41" fill="#B7D9B8" />
      <path d="M347 146c2-21 19-37 39-37h8c22 0 38 17 39 37h-86Z" fill="#457C6B" />
      <path d="M383 104h14v13l-8 5-6-5v-13Z" fill="#B97756" />
      <path d="M372 82c0-12 8-18 17-18 12 0 19 9 19 20l-2 14h-33l-1-16Z" fill="#292E41" />
      <path d="M377 83c7 0 15-2 19-7 2 5 4 8 8 10v9c0 9-6 17-14 17s-14-7-14-17l1-12Z" fill="#E5AA83" />
      <path d="M383 91h1m13 0h1m-11 9c2 1 4 1 6 0" stroke="#542D36" strokeWidth="1.5" strokeLinecap="round" />
    </g>
    <rect x="323" y="148" width="125" height="101" rx="16" fill="#E5DBFA" />
    <g clipPath="url(#auth-bottom-tile)">
      <circle cx="382" cy="214" r="39" fill="#CCC0EF" />
      <path d="M344 257c5-19 20-32 38-32h8c20 0 34 13 40 32h-86Z" fill="#6551A6" />
      <path d="M378 217h15v13l-7 5-8-7v-11Z" fill="#95553E" />
      <path d="M368 205c-8-21 4-34 18-34 15 0 20 11 18 25l-3 15h-32l-1-6Z" fill="#38284B" />
      <path d="M371 196c5-1 9-5 12-12 2 6 9 11 17 12v9c0 10-6 18-14 18-9 0-15-8-15-18v-9Z" fill="#B87653" />
      <path d="M378 202h1m13 0h1m-11 10c2 2 5 2 7 0" stroke="#451C28" strokeWidth="1.5" strokeLinecap="round" />
    </g>
    <circle cx="34" cy="32" r="5.5" fill="#C8E5BA" />
    <path d="M459 78v16m-8-8h16M30 172v16m-8-8h16" stroke="#B4C9FA" strokeWidth="2" strokeLinecap="round" />
    <path d="M113 251h18m7 0h32" stroke="#89ACED" strokeWidth="2.8" strokeLinecap="round" />
  </svg>;
}
