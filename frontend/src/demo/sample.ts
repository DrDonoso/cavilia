import type { Account, Backlog, Capture, Kind, Locale, Models, Note } from '../api/client'
import { translate } from '../locale'

export function emptyQuota(): Models['QuotaView'] {
  const now = new Date()
  return {
    classification_limit_usd: null,
    transcription_limit_minutes: null,
    classification_usd: '0',
    transcription_ms: 0,
    input_tokens: 0,
    output_tokens: 0,
    cost_partial: false,
    tokens_partial: false,
    transcription_partial: false,
    classification_paused: false,
    resets_on: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 10),
  }
}

export function sample(locale: Locale) {
  const t = translate(locale)
  const user: Account = {
    id: 1,
    name: 'Alex Vega',
    username: 'alex',
    locale,
    google_linked: false,
    is_admin: true,
    email: 'alex@example.org',
    ai_quota: emptyQuota(),
  }
  const people: Account[] = [
    user,
    {
      ...user,
      id: 2,
      name: 'Sam Mora',
      username: 'sam',
      is_admin: false,
      email: 'sam@example.org',
      ai_quota: {
        ...emptyQuota(),
        classification_limit_usd: '1',
        classification_usd: '0.8',
        input_tokens: 42_000,
        output_tokens: 9500,
        transcription_limit_minutes: 60,
        transcription_ms: 885_000,
        cost_partial: true,
        classification_paused: true,
      },
    },
  ]
  const columns = ['todo', 'doing', 'done'].map((id) => ({ id, name: '' }))
  const backlogs: Backlog[] = [
    {
      id: 1,
      title: t('Casa', 'Home'),
      color: 'fern',
      role: 'owner',
      shared: false,
      saved_view: null,
      columns,
      description: t(
        'Arreglos, compras y pequeñas mejoras para casa.',
        'Repairs, shopping and small home improvements.',
      ),
    },
    {
      id: 2,
      title: t('Estudio creativo', 'Design studio'),
      color: 'iris',
      role: 'owner',
      shared: true,
      saved_view: null,
      columns,
      description: t(
        'Ideas, referencias y próximos pasos para la nueva colección.',
        'Ideas, references and next steps for the new collection.',
      ),
    },
    {
      id: 3,
      title: t('Escapadas', 'Weekend trips'),
      color: 'ochre',
      role: 'editor',
      shared: true,
      saved_view: null,
      columns,
      description: t('Lugares para visitar en buena compañía.', 'Places to explore in good company.'),
    },
    {
      id: 4,
      title: t('Lecturas', 'Reading list'),
      color: 'blue',
      role: 'owner',
      shared: false,
      saved_view: null,
      columns,
      description: t('Libros, artículos y temas para investigar.', 'Books, articles and research topics.'),
    },
  ]
  const notes: Note[] = []
  const captures: Capture[] = []
  function add(
    space: number,
    state: number,
    kind: Kind,
    title: string,
    content: string,
    tags: string[],
    review = false,
  ) {
    const id = notes.length + 1
    const created = new Date(Date.now() - id * 21_600_000).toISOString()
    const suggestion = state < 0
    notes.push({
      id,
      title,
      content,
      tags,
      kind,
      archived: false,
      author: true,
      created_at: created,
      updated_at: created,
      column_id: suggestion ? null : columns[state].id,
      board_position: null,
      capture_id: id,
      reviewed: !review,
      backlog_id: suggestion ? null : space,
      suggested_backlog_id: suggestion ? space || null : null,
    })
    captures.push({
      id,
      created_at: created,
      text: `${title}. ${content}`,
      transcript: null,
      error: null,
      state: 'ready',
      has_audio: false,
      audio_bytes: null,
      audio_duration_ms: null,
    })
  }
  add(
    1,
    0,
    'idea',
    t('Un rincón de lectura junto a la ventana', 'A reading nook by the window'),
    t('Mover la butaca y probar una lámpara de luz cálida.', 'Move the armchair and try a warm floor lamp.'),
    [t('salón', 'living room'), t('luz', 'lighting')],
    true,
  )
  add(
    2,
    -1,
    'improvement',
    t('Probar tintas naturales para las portadas', 'Try natural inks for the covers'),
    t(
      'Comparar muestras sobre papel reciclado antes de imprimir.',
      'Compare samples on recycled paper before printing.',
    ),
    [t('papel', 'paper'), t('color', 'color')],
    true,
  )
  add(
    3,
    -1,
    'task',
    t('Guardar la ruta del faro para el sábado', 'Save the lighthouse trail for Saturday'),
    t(
      'Salir temprano y volver por el sendero de la costa.',
      'Start early and return along the coastal path.',
    ),
    [t('senderismo', 'hiking')],
    true,
  )
  add(
    4,
    0,
    'reminder',
    t('Buscar el ensayo sobre jardines urbanos', 'Find the essay on urban gardens'),
    t('Preguntar en la biblioteca del barrio.', 'Ask at the neighborhood library.'),
    [t('ensayo', 'essay')],
    true,
  )
  add(
    0,
    -1,
    'idea',
    t('Grabar los sonidos del mercado', 'Record the sounds of the market'),
    t('Crear una pequeña biblioteca de paisajes sonoros.', 'Start a small library of soundscapes.'),
    [t('sonido', 'sound')],
    true,
  )
  add(
    2,
    0,
    'idea',
    t('Mapa ilustrado del barrio', 'Illustrated neighborhood map'),
    t(
      'Un desplegable con los talleres que participan en la feria.',
      'A foldout showing every workshop taking part in the fair.',
    ),
    [t('ilustración', 'illustration')],
  )
  add(
    2,
    0,
    'task',
    t('Pedir muestras de papel', 'Order paper samples'),
    t('Comparar gramajes y textura en luz natural.', 'Compare textures and weights in natural light.'),
    [t('papel', 'paper')],
  )
  add(
    2,
    1,
    'improvement',
    t('Ajustar la paleta de la colección', 'Refine the collection palette'),
    t('Usar azul tinta, terracota y un tono arena.', 'Try ink blue, terracotta and sand.'),
    [t('color', 'color'), t('diseño', 'design')],
  )
  add(
    2,
    1,
    'task',
    t('Fotografiar el proceso', 'Photograph the process'),
    t('Documentar cada paso de la encuadernación.', 'Document each step of the bookbinding process.'),
    [t('foto', 'photo')],
  )
  add(
    2,
    2,
    'task',
    t('Reservar el taller de impresión', 'Book the print studio'),
    t('Confirmar el espacio para el primer tiraje.', 'Confirm the space for our first print run.'),
    [t('producción', 'production')],
  )
  add(
    2,
    2,
    'idea',
    t('Colección de referencias', 'Reference collection'),
    t('Reunir los bocetos y las portadas favoritas.', 'Collect sketches and favorite covers.'),
    [t('inspiración', 'inspiration')],
  )
  add(
    3,
    1,
    'task',
    t('Revisar el equipo de montaña', 'Check hiking gear'),
    t('Preparar dos mochilas y el mapa.', 'Pack two bags and a map.'),
    [t('equipo', 'gear')],
  )
  add(4, 2, 'task', t('Devolver el atlas', 'Return the atlas'), '', [t('libros', 'books')])
  notes[notes.length - 1].archived = true
  return { user, people, backlogs, notes, captures, columns }
}
