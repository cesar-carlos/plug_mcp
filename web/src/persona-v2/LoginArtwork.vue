<template>
  <svg aria-hidden="true" viewBox="0 0 620 400" fill="none" class="login-art">
    <defs>
      <linearGradient id="surface" x1="0%" y1="15%" x2="83%" y2="94%">
        <stop stop-color="#83f4ff" />
        <stop offset=".44" stop-color="#229deb" />
        <stop offset="1" stop-color="#1649c0" />
      </linearGradient>
      <linearGradient id="rim">
        <stop stop-color="#55dcff" />
        <stop offset=".07" stop-color="#106cae" />
        <stop offset=".46" stop-color="#10abe5" />
        <stop offset=".5" stop-color="#59ecff" />
        <stop offset=".57" stop-color="#146ab7" />
        <stop offset=".92" stop-color="#103880" />
        <stop offset="1" stop-color="#48d5ff" />
      </linearGradient>
      <linearGradient id="glass" x2=".7" y2="1">
        <stop stop-color="#5de4ff" stop-opacity=".7" />
        <stop offset=".69" stop-color="#2288d9" stop-opacity=".12" />
        <stop offset="1" stop-color="#44cfff" stop-opacity=".58" />
      </linearGradient>
      <pattern id="network" width="66" height="38" patternUnits="userSpaceOnUse">
        <path stroke="#72caff" opacity=".19" d="M0 0L66 38M66 0 0 38" />
        <circle cx="33" cy="19" r="1.3" fill="#c8ffff" opacity=".35" />
      </pattern>
      <radialGradient id="fade">
        <stop offset=".48" stop-color="white" />
        <stop offset="1" stop-color="white" stop-opacity="0" />
      </radialGradient>
      <mask id="edges"><ellipse cx="310" cy="209" rx="329" ry="194" fill="url(#fade)" /></mask>
      <path
        id="tile"
        d="M183 125Q167 116 183 107L294 43Q310 34 326 43L437 107Q453 116 437 125L326 189Q310 198 294 189Z"
      />
      <path
        id="side"
        d="M175 116V133Q175 138 183 142L294 206Q310 215 326 206L437 142Q445 138 445 133V116Q445 121 437 125L326 189Q310 198 294 189L183 125Q175 121 175 116Z"
      />
      <g id="shelf" stroke="#81eaff">
        <use href="#side" fill="url(#rim)" opacity=".65" />
        <use href="#tile" fill="url(#glass)" />
        <use href="#tile" transform="translate(31 11.6) scale(.9)" opacity=".45" />
      </g>
      <g id="port">
        <ellipse rx="12" ry="7" fill="#154986" stroke="#47c2ff" />
        <ellipse rx="5" ry="3" fill="#9efcff" />
      </g>
    </defs>
    <rect width="620" height="400" fill="url(#network)" mask="url(#edges)" />
    <g stroke="#54cef9" stroke-width="1.6">
      <path
        d="m310 285 99 57 99-57v-38l66-38M46 209l66-38v-38l66-38M112 285l66 38 132-76M442 95l66 38-99 57"
      />
      <path d="M79 228l99 57 99-57m165-19 99-57" stroke-dasharray="5 6" />
    </g>
    <use href="#port" x="46" y="209" />
    <use href="#port" x="112" y="285" />
    <use href="#port" x="574" y="209" />
    <use href="#port" x="508" y="133" />
    <use href="#port" x="409" y="342" />
    <use href="#shelf" y="119" opacity=".73" />
    <use href="#shelf" y="62" />
    <use href="#side" fill="url(#rim)" stroke="#66daf7" />
    <use href="#tile" fill="url(#surface)" stroke="#adfaff" stroke-width="1.8" />
    <use href="#tile" transform="translate(18.6 6.96) scale(.94)" stroke="#e0fbff" opacity=".44" />
    <g
      transform="matrix(.82 .47 -.82 .47 310 116)"
      stroke="#f2feff"
      stroke-width="10"
      stroke-linejoin="round"
    >
      <path d="M-40-51H40L8-4M40 51H-40L-8 4M-40-51-8-4M40 51 8 4" />
    </g>
    <g fill="#a2fcff">
      <path
        v-for="n in 3"
        :key="n"
        :transform="'translate(' + n * 10 + ' ' + n * -5.8 + ')'"
        d="M360 171l6-3.4v5l-6 3.4Z"
      />
    </g>
  </svg>
</template>
