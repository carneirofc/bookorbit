import { flushPromises, shallowMount } from '@vue/test-utils'
import { Permission } from '@bookorbit/types'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { i18n } from '@/i18n'
import { api } from '@/lib/api'
import { resetLibraries } from '@/features/library/composables/useLibraries'
import RequestDetailPanel from '../components/RequestDetailPanel.vue'

vi.mock('@/lib/api', () => ({ api: vi.fn<typeof api>() }))
vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRouter: () => ({}),
  useRoute: () => ({ params: { id: '7' } }),
}))
const account = vi.hoisted(() => ({ value: { id: 1, permissions: [] as string[] } }))
vi.mock('@/features/auth/composables/useAuth', () => ({ useAuth: () => ({ user: account }) }))
vi.mock('../composables/useBookRequestProgress', () => ({
  useBookRequestProgress: () => ({
    progressByRequest: { value: {} },
    onRequestsChanged: vi.fn<() => void>(),
    pruneSettledProgress: vi.fn<() => void>(),
  }),
}))

beforeEach(() => {
  resetLibraries()
  account.value = { id: 1, permissions: [Permission.ManageBookRequests] }
})

it.each([
  { accessLevel: 'editor', offered: true },
  { accessLevel: 'viewer', offered: false },
])('offers a self-fulfiller the release picker for a library they hold as $accessLevel: $offered', async ({ accessLevel, offered }) => {
  account.value = { id: 1, permissions: [Permission.BookRequestAccess, Permission.BookRequestSelfFulfill] }
  const request = {
    id: 7,
    userId: 1,
    title: 'Dune',
    authors: [],
    mediaKind: 'ebook',
    status: 'approved',
    targetLibraryId: 3,
    targetLibraryName: 'Books',
    targetFolderId: 5,
    targetBookId: null,
    subscribers: [],
    preferredFormats: [],
  }
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === '/api/v1/libraries') return Response.json([{ id: 3, name: 'Books', folders: [{ id: 5 }], accessLevel }])
    if (url === '/api/v1/book-requests/7') return Response.json(request)
    return Response.json({})
  })

  const wrapper = shallowMount(RequestDetailPanel, {
    global: { renderStubDefaultSlot: true, stubs: { RouterLink: true, Button: false, Primitive: false } },
  })
  onTestFinished(() => wrapper.unmount())
  await flushPromises()

  expect(wrapper.text()).toContain('Dune')
  expect(wrapper.text().includes(i18n.global.t('bookRequests.actions.pickRelease'))).toBe(offered)
})

it.each([
  { accessLevel: 'editor', filable: true },
  { accessLevel: 'viewer', filable: false },
])('lets a self-fulfiller file a held import into a library they hold as $accessLevel: $filable', async ({ accessLevel, filable }) => {
  account.value = { id: 1, permissions: [Permission.BookRequestAccess, Permission.BookRequestSelfFulfill] }
  const request = {
    id: 7,
    userId: 1,
    title: 'Dune',
    authors: [],
    mediaKind: 'ebook',
    status: 'needs_review',
    targetLibraryId: 3,
    targetLibraryName: 'Books',
    targetFolderId: 5,
    targetBookId: null,
    subscribers: [],
    preferredFormats: [],
  }
  const review = { requestId: 7, bookDockFileId: 100, verification: null, files: [], totalSizeBytes: null, canFile: true, heldOnRequest: true }
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === '/api/v1/libraries') return Response.json([{ id: 3, name: 'Books', folders: [{ id: 5 }], accessLevel }])
    if (url === '/api/v1/book-requests/7') return Response.json(request)
    if (url === '/api/v1/book-request-fulfilment/7/review') return Response.json(review)
    return Response.json({})
  })

  const wrapper = shallowMount(RequestDetailPanel, {
    global: { renderStubDefaultSlot: true, stubs: { RouterLink: true, Button: false, Primitive: false } },
  })
  onTestFinished(() => wrapper.unmount())
  await flushPromises()

  const fileIt = wrapper.findAll('button').find((button) => button.text() === i18n.global.t('bookRequests.review.fileIt'))
  expect(fileIt?.attributes('disabled') === undefined).toBe(filable)
  expect(fileIt).toBeDefined()
})

it('keeps the saved library and folder when the approver switches back from a visible library', async () => {
  const destination = { targetLibraryId: 42, targetFolderId: 71 }
  const request = {
    id: 7,
    userId: 2,
    title: 'Dune',
    authors: [],
    mediaKind: 'ebook',
    status: 'pending',
    targetLibraryName: null,
    targetBookId: null,
    subscribers: [],
    preferredFormats: [],
    ...destination,
  }
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === '/api/v1/libraries') return Response.json([{ id: 3, name: 'Books', folders: [{ id: 5 }] }])
    if (url === '/api/v1/book-requests/7') return Response.json(request)
    if (url === '/api/v1/admin/book-requests/7/approve') return Response.json({ ...request, status: 'approved' })
    return Response.json({})
  })

  const wrapper = shallowMount(RequestDetailPanel, {
    global: { renderStubDefaultSlot: true, stubs: { RouterLink: true, Button: false, Primitive: false } },
  })
  onTestFinished(() => wrapper.unmount())
  await flushPromises()

  const library = wrapper.get<HTMLSelectElement>('#request-target-library')
  expect(library.element.value).toBe('42')
  expect(library.element.selectedOptions[0]?.textContent?.trim()).toBeTruthy()
  await library.setValue('3')
  await library.setValue('42')
  await wrapper.get('button[aria-keyshortcuts="a"]').trigger('click')
  await flushPromises()

  const approval = vi.mocked(api).mock.calls.find(([url]) => url === '/api/v1/admin/book-requests/7/approve')
  expect(JSON.parse(String(approval?.[1]?.body))).toEqual(destination)
})

it('stores an edited narrator before the approval, which may start the automatic search', async () => {
  const request = {
    id: 7,
    userId: 2,
    title: 'Dune',
    authors: [],
    mediaKind: 'audiobook',
    status: 'pending',
    narrator: 'Scott Brick',
    targetLibraryId: 3,
    targetLibraryName: 'Books',
    targetFolderId: 5,
    targetBookId: null,
    subscribers: [],
    preferredFormats: [],
  }
  let narratorSaves = true
  vi.mocked(api).mockReset()
  vi.mocked(api).mockImplementation(async (url) => {
    if (url === '/api/v1/libraries') return Response.json([{ id: 3, name: 'Books', folders: [{ id: 5 }] }])
    if (url === '/api/v1/book-requests/7') return Response.json(request)
    if (url === '/api/v1/book-requests/7/narrator') {
      return narratorSaves ? Response.json({ ...request, narrator: 'Simon Vance' }) : Response.json({ message: 'No' }, { status: 400 })
    }
    if (url === '/api/v1/admin/book-requests/7/approve') return Response.json({ ...request, narrator: 'Simon Vance', status: 'approved' })
    return Response.json({})
  })
  const wrapper = shallowMount(RequestDetailPanel, {
    global: { renderStubDefaultSlot: true, stubs: { RouterLink: true, Button: false, Primitive: false } },
  })
  onTestFinished(() => wrapper.unmount())
  await flushPromises()
  const posted = () =>
    vi
      .mocked(api)
      .mock.calls.filter(([, init]) => init?.method === 'POST')
      .map(([url]) => url)

  const field = wrapper.get<HTMLInputElement>('#request-narrator')
  expect(field.element.value).toBe('Scott Brick')
  await field.setValue('  Simon   Vance ')
  expect(posted()).toEqual([])

  // Approving anyway would let the search start for a recording nobody asked for.
  narratorSaves = false
  await wrapper.get('button[aria-keyshortcuts="a"]').trigger('click')
  await flushPromises()
  expect(posted()).toEqual(['/api/v1/book-requests/7/narrator'])

  narratorSaves = true
  await wrapper.get('button[aria-keyshortcuts="a"]').trigger('click')
  await flushPromises()
  expect(posted().slice(1)).toEqual(['/api/v1/book-requests/7/narrator', '/api/v1/admin/book-requests/7/approve'])
  const change = vi.mocked(api).mock.calls.find(([url]) => url === '/api/v1/book-requests/7/narrator')
  expect(JSON.parse(String(change?.[1]?.body))).toEqual({ narrator: 'Simon Vance' })
})
