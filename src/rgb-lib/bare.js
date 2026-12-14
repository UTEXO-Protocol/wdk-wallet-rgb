// Copyright 2026 UTEXO
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.
'use strict'
'use strict'

// The rgb-lib binding on Bare: @utexo/rgb-lib-bare, a Bare addon over the rgb-lib C FFI. The package resolves
// '#rgb-lib' here under the "bare" condition (see package.json "imports").

import rgblib from '@utexo/rgb-lib-bare'

/** @type {any} */
const binding = rgblib

export default binding
