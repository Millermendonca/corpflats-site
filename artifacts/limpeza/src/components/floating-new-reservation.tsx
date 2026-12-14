import React, { useState, useEffect, useRef, useCallback, Suspense, lazy } from 'react';
import { useLocation } from 'wouter';
import { useGetMe } from '@workspace/api-client-react';
import { Plus, GripVertical, CalendarPlus, Minimize2, Maximize2, Loader2 } from 'lucide-react';
import { hasModuleAccess } from '@/lib/permissions';

const PmsCalendarLazy = lazy(() => import('@/pages/pms-calendar'));

const POS_STORAGE_KEY = 'corpflats_floating_new_res_pos_v1';
const POS_STORAGE_KEY_MOBILE = 'corpflats_floating_new_res_pos_mobile_v1';
const COMPACT_STORAGE_KEY = 'corpflats_floating_new_res_compact_v1';

interface StoredRatio {
  xRatio: number;
  yRatio: number;
}

function getSafeBounds(elWidth: number, elHeight: number) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const isMobile = vw < 768;
  const minX = 8;
  const maxX = Math.max(8, vw - elWidth - 8);
  // No mobile, nunca sobrepor o header fixo (~62px) nem a barra de navegação inferior (~72px)
  const minY = isMobile ? 64 : 8;
  const maxY = Math.max(minY, vh - elHeight - (isMobile ? 76 : 12));
  return { vw, vh, isMobile, minX, maxX, minY, maxY };
}

function getDefaultPosition(compact: boolean): { x: number; y: number } {
  if (typeof window === 'undefined') {
    return { x: 20, y: 72 };
  }
  const approxWidth = compact ? 64 : 168;
  const approxHeight = 44;
  const { vw, vh, isMobile, minX, maxX, minY, maxY } = getSafeBounds(approxWidth, approxHeight);

  // Posição inicial padrão: canto inferior direito (acima da barra inferior no mobile)
  const defaultX = Math.max(minX, vw - approxWidth - (isMobile ? 12 : 24));
  const defaultY = Math.min(maxY, Math.max(minY, vh - approxHeight - (isMobile ? 80 : 24)));

  try {
    const storageKey = isMobile ? POS_STORAGE_KEY_MOBILE : POS_STORAGE_KEY;
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      const parsed: StoredRatio = JSON.parse(raw);
      if (
        typeof parsed.xRatio === 'number' &&
        typeof parsed.yRatio === 'number' &&
        !isNaN(parsed.xRatio) &&
        !isNaN(parsed.yRatio)
      ) {
        const x = Math.min(Math.max(minX, Math.round(parsed.xRatio * vw)), maxX);
        const y = Math.min(Math.max(minY, Math.round(parsed.yRatio * vh)), maxY);
        return { x, y };
      }
    }
  } catch {
    // Fallback to default
  }

  return { x: defaultX, y: defaultY };
}

export function FloatingNewReservationButton() {
  const { data: user, isLoading } = useGetMe();
  const [location] = useLocation();

  const [isCompact, setIsCompact] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(COMPACT_STORAGE_KEY);
      if (saved !== null) return saved === 'true';
      // No celular, inicia compacto por padrão para não obstruir cards e valores
      return typeof window !== 'undefined' && window.innerWidth < 768;
    } catch {
      return typeof window !== 'undefined' && window.innerWidth < 768;
    }
  });

  const [pos, setPos] = useState<{ x: number; y: number }>(() => getDefaultPosition(isCompact));
  const [isDragging, setIsDragging] = useState(false);
  const [isResModalOpen, setIsResModalOpen] = useState(false);
  const [isModalMounted, setIsModalMounted] = useState(false);
  const [isOpeningModal, setIsOpeningModal] = useState(false);
  const unmountTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const isDraggingRef = useRef(false);
  const hasMovedRef = useRef(false);
  const dragStartRef = useRef({
    clientX: 0,
    clientY: 0,
    startLeft: 0,
    startTop: 0,
  });

  // Mantém o botão sempre dentro dos limites visíveis da tela (sem sobrepor header/barra inferior no mobile)
  const clampToViewport = useCallback(() => {
    if (typeof window === 'undefined') return;
    const elWidth = containerRef.current?.offsetWidth || (isCompact ? 64 : 168);
    const elHeight = containerRef.current?.offsetHeight || 44;
    const { minX, maxX, minY, maxY } = getSafeBounds(elWidth, elHeight);
    setPos(prev => ({
      x: Math.min(maxX, Math.max(minX, prev.x)),
      y: Math.min(maxY, Math.max(minY, prev.y)),
    }));
  }, [isCompact]);

  useEffect(() => {
    clampToViewport();
    window.addEventListener('resize', clampToViewport);
    return () => window.removeEventListener('resize', clampToViewport);
  }, [clampToViewport]);

  // Escuta estado do modal de Nova Reserva para não sobrepor o próprio modal aberto
  useEffect(() => {
    const handleModalState = (e: Event) => {
      const customEvent = e as CustomEvent<{ open: boolean }>;
      if (customEvent.detail && typeof customEvent.detail.open === 'boolean') {
        const isOpen = customEvent.detail.open;
        setIsResModalOpen(isOpen);
        if (isOpen) {
          setIsOpeningModal(false);
          if (openingTimeoutRef.current) {
            clearTimeout(openingTimeoutRef.current);
            openingTimeoutRef.current = null;
          }
          if (unmountTimerRef.current) {
            clearTimeout(unmountTimerRef.current);
            unmountTimerRef.current = null;
          }
          setIsModalMounted(true);
        } else {
          if (unmountTimerRef.current) clearTimeout(unmountTimerRef.current);
          unmountTimerRef.current = setTimeout(() => {
            setIsModalMounted(false);
            unmountTimerRef.current = null;
          }, 300);
        }
      }
    };
    window.addEventListener('gfm-res-modal-state', handleModalState);
    return () => {
      window.removeEventListener('gfm-res-modal-state', handleModalState);
      if (unmountTimerRef.current) clearTimeout(unmountTimerRef.current);
      if (openingTimeoutRef.current) clearTimeout(openingTimeoutRef.current);
    };
  }, []);

  // Exclusivo para login de Administrador / Dev com permissão de Reservas em telas administrativas
  const isAdminUser =
    !isLoading &&
    user &&
    (user.role === 'admin' || user.role === 'dev') &&
    hasModuleAccess(user as any, '/reservas');
  const isHiddenRoute =
    location === '/login' ||
    location.startsWith('/login') ||
    location.startsWith('/portaria') ||
    location.startsWith('/tablet') ||
    location.startsWith('/recepcao') ||
    location.startsWith('/reception') ||
    location.startsWith('/frigobar-reposicao') ||
    location.startsWith('/anserve/reposicao') ||
    location === '/tv' ||
    location.startsWith('/tv/');

  if (!isAdminUser || isHiddenRoute) {
    return null;
  }

  const isOnReservationsPage =
    location === '/reservas' ||
    location === '/pms-calendar' ||
    location === '/lista-reservas' ||
    location === '/central-reservas' ||
    location === '/todas-reservas' ||
    location === '/caixa-entrada-ota' ||
    location === '/ota-inbox' ||
    location === '/quarentena';

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement).closest('[data-no-drag]')) return;

    isDraggingRef.current = true;
    hasMovedRef.current = false;
    setIsDragging(true);

    const rect = containerRef.current?.getBoundingClientRect();
    const currentLeft = rect ? rect.left : pos.x;
    const currentTop = rect ? rect.top : pos.y;

    dragStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      startLeft: currentLeft,
      startTop: currentTop,
    };

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    const dx = e.clientX - dragStartRef.current.clientX;
    const dy = e.clientY - dragStartRef.current.clientY;

    if (!hasMovedRef.current && Math.hypot(dx, dy) > 6) {
      hasMovedRef.current = true;
    }

    if (hasMovedRef.current) {
      const elWidth = containerRef.current?.offsetWidth || (isCompact ? 64 : 168);
      const elHeight = containerRef.current?.offsetHeight || 44;
      const { minX, maxX, minY, maxY } = getSafeBounds(elWidth, elHeight);
      const nextX = Math.min(maxX, Math.max(minX, dragStartRef.current.startLeft + dx));
      const nextY = Math.min(maxY, Math.max(minY, dragStartRef.current.startTop + dy));
      setPos({ x: nextX, y: nextY });
    }
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    setIsDragging(false);

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}

    if (hasMovedRef.current) {
      try {
        const rect = containerRef.current?.getBoundingClientRect();
        if (rect && window.innerWidth > 0 && window.innerHeight > 0) {
          const storageKey = window.innerWidth < 768 ? POS_STORAGE_KEY_MOBILE : POS_STORAGE_KEY;
          localStorage.setItem(
            storageKey,
            JSON.stringify({
              xRatio: rect.left / window.innerWidth,
              yRatio: rect.top / window.innerHeight,
            })
          );
        }
      } catch {}

      setTimeout(() => {
        hasMovedRef.current = false;
      }, 60);
    }
  };

  const handleTriggerNewReservation = () => {
    if (hasMovedRef.current || isOpeningModal) return;
    if (isOnReservationsPage) {
      window.dispatchEvent(new CustomEvent('open-new-reservation-modal'));
    } else {
      if (!isModalMounted) {
        setIsOpeningModal(true);
        if (openingTimeoutRef.current) clearTimeout(openingTimeoutRef.current);
        openingTimeoutRef.current = setTimeout(() => {
          setIsOpeningModal(false);
          openingTimeoutRef.current = null;
        }, 8000);
      }
      setIsModalMounted(true);
      window.dispatchEvent(new CustomEvent('open-new-reservation-modal'));
    }
  };

  const toggleCompactMode = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsCompact(prev => {
      const next = !prev;
      try {
        localStorage.setItem(COMPACT_STORAGE_KEY, String(next));
      } catch {}
      return next;
    });
  };

  return (
    <>
      {/* Monta os modais do PMS sob demanda apenas quando o usuário solicita abertura fora de /reservas */}
      {!isOnReservationsPage && isModalMounted && (
        <Suspense fallback={null}>
          <PmsCalendarLazy modalOnly autoOpenNewRes />
        </Suspense>
      )}

      {!isResModalOpen && (
        <div
          ref={containerRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onClick={handleTriggerNewReservation}
          style={{
            left: `${pos.x}px`,
            top: `${pos.y}px`,
          }}
          className={`fixed z-40 print:hidden touch-none select-none flex items-center rounded-full bg-gradient-to-r from-[#091E26] via-[#0F3D4C] to-[#091E26] text-white shadow-xl border border-[#C5A059]/60 backdrop-blur-xs transition-shadow ${
            isDragging
              ? 'cursor-grabbing scale-105 shadow-2xl ring-2 ring-[#C5A059]/70'
              : 'cursor-grab hover:shadow-2xl hover:brightness-110 active:scale-95'
          } ${isCompact ? 'p-1.5 gap-0.5' : 'pl-2 pr-2 py-2 gap-1.5'}`}
          title="Clique para abrir Nova Reserva • Segure e arraste para mover para qualquer lugar da tela"
        >
          {/* Ícone de arraste visível no modo expandido */}
          {!isCompact && (
            <GripVertical className="w-3.5 h-3.5 text-[#C5A059]/80 shrink-0 -mr-0.5 pointer-events-none" />
          )}

          {/* Ícone principal + */}
          <div className="w-6 h-6 rounded-full bg-[#C5A059]/20 border border-[#C5A059]/40 flex items-center justify-center shrink-0 pointer-events-none">
            {isOpeningModal ? (
              <Loader2 className="w-3.5 h-3.5 text-[#E5C98B] animate-spin" />
            ) : isCompact ? (
              <CalendarPlus className="w-3.5 h-3.5 text-[#E5C98B]" />
            ) : (
              <Plus className="w-4 h-4 text-[#E5C98B] stroke-[2.5]" />
            )}
          </div>

          {/* Rótulo do botão */}
          {!isCompact && (
            <span className="text-xs font-extrabold tracking-tight whitespace-nowrap pr-0.5 pointer-events-none">
              {isOpeningModal ? 'Abrindo...' : 'Nova Reserva'}
            </span>
          )}

          {/* Botão discreto para encolher/expandir caso queira deixar ainda menor */}
          <button
            type="button"
            data-no-drag="true"
            onClick={toggleCompactMode}
            className="w-5 h-5 rounded-full hover:bg-white/25 text-white/75 hover:text-white flex items-center justify-center transition-colors shrink-0 cursor-pointer"
            title={isCompact ? 'Expandir botão Nova Reserva' : 'Compactar botão (apenas ícone)'}
          >
            {isCompact ? (
              <Maximize2 className="w-2.5 h-2.5" />
            ) : (
              <Minimize2 className="w-3 h-3" />
            )}
          </button>
        </div>
      )}
    </>
  );
}
