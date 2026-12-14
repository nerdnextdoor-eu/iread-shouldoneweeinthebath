# Auth0 login page: theme in the site's style

The admin login (Auth0 Universal Login) can't use our own HTML without a custom domain
(Auth0 docs, Customize Universal Login Page Templates). The no-code theme editor needs
neither, and covers colours, font, borders, background and logo. Values below match
`public/index.html` and `public/admin/`.

Where: Auth0 Dashboard → **Branding → Universal Login → Customization Options**.
Fill in each section, then **Save and Publish**. Field names may differ slightly in the
dashboard; the API names are given too.

Use the live address once PR #2 is merged. Until then, the same paths work on the preview:
`https://deploy-preview-2--iread-shouldoneweeint.netlify.app/...`

## Colors
| Field | API name | Value |
|---|---|---|
| Primary button | `primary_button` | `#2B2825` |
| Primary button label | `primary_button_label` | `#EFE9DB` |
| Secondary button border | `secondary_button_border` | `#CFC6B4` |
| Secondary button label | `secondary_button_label` | `#2B2825` |
| Base focus color | `base_focus_color` | `#2B2825` |
| Base hover color | `base_hover_color` | `#5E574E` |
| Links / focused components | `links_focused_components` | `#2B2825` |
| Header | `header` | `#2B2825` |
| Body text | `body_text` | `#5E574E` |
| Widget background | `widget_background` | `#F7F3EA` |
| Widget border | `widget_border` | `#CFC6B4` |
| Input labels / placeholders | `input_labels_placeholders` | `#5E574E` |
| Input filled text | `input_filled_text` | `#2B2825` |
| Input border | `input_border` | `#CFC6B4` |
| Input background | `input_background` | `#FFFFFF` |
| Icons | `icons` | `#5E574E` |
| Error | `error` | `#9A3B2E` |
| Success | `success` | `#3E6B48` |

## Fonts
| Field | Value |
|---|---|
| Font URL | `https://iread.shouldoneweeinthebath.stream/fonts/special-elite-latin-400-normal.woff` |
| Reference text size | 16 px |
| Title | 150%, not bold |
| Subtitle, body text, buttons, input labels, links | 100%, not bold |
| Links style | underlined |

Special Elite is the typewriter font of the counter and the admin page. Auth0 takes one
WOFF file; `netlify.toml` serves `/fonts/*.woff` with `Access-Control-Allow-Origin: *`, which
Auth0's docs require for a font loaded from another site. Special Elite has no bold, so leave
bold off everywhere (a browser would fake it).

## Borders
| Field | Value |
|---|---|
| Buttons style | rounded, radius 6 px, border weight 0 |
| Inputs style | rounded, radius 6 px, border weight 1.5 px (or 1) |
| Widget corner radius | 8 px |
| Widget border weight | 1 px |
| Widget shadow | off |

## Widget
| Field | Value |
|---|---|
| Logo URL (under Branding → Universal Login, or the Customization logo field) | `https://iread.shouldoneweeinthebath.stream/brand/login-logo.png` |
| Logo position | center |
| Logo height | 56 px |
| Header text alignment | center |

The logo is a transparent PNG (660 × 111 px): the book title in the poem's handwriting
font, underlined, with "guestbook admin" in typewriter below.

## Page background
| Field | Value |
|---|---|
| Page layout | center |
| Background color | `#EFE9DB` |
| Background image | none |

## Wording on the page (optional)
Auth0's default heading reads like "Log in to <tenant> to continue to <application>".
Two names feed it, both harmless to change:
- **Settings → General → Friendly Name**: `Should One Wee In The Bath?`
- **Applications → iread admin → Name**: `the guestbook admin`

(This is how the default text is built as far as we know; not checked against Auth0's text
reference. Check the result in the editor's preview.)
