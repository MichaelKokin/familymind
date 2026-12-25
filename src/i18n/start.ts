/** Strings of the start-link entry: a person opens a link, names themself and lands in their own family space. */
export const startText = {
  pageTitle: "Family Mind · начать", description: "Личное семейное пространство.",
  brand: "Family Mind",
  checking: "Открываем приглашение…",
  title: "Как вас зовут?",
  lead: "Вы окажетесь в центре своей семьи. Дальше добавим родителей, бабушек и дедушек, фотографии и истории.",
  name: "Имя и фамилия", namePlaceholder: "Например, Анна Петрова",
  birthYear: "Год рождения", birthYearHint: "необязательно",
  birthPlace: "Где вы родились",
  submit: "Открыть мою семью", creating: "Создаём пространство…",
  privacy: "Пространство видите только вы и те, кого вы позовёте сами. Это тестовая версия: администратор сервиса технически может открыть данные.",
  invalidYear: "Год — четыре цифры, например 1985.",
  nameRequired: "Напишите, как вас зовут.",
  existingTitle: "У вас уже есть пространство в этом браузере",
  existingOpen: "Открыть моё пространство", existingNew: "Это не я, начать новое",
  noCode: "Ссылка неполная", noCodeHint: "Откройте ссылку из приглашения целиком, вместе с частью после знака #.",
  unknown: "Ссылка не подходит", unknownHint: "Попросите новую ссылку у того, кто вас пригласил.",
  usedUp: "По этой ссылке уже пришли все приглашённые", usedUpHint: "Попросите новую ссылку у того, кто вас пригласил.",
  expired: "Срок ссылки истёк", expiredHint: "Попросите новую ссылку у того, кто вас пригласил.",
  failed: "Не получилось", failedHint: "Проверьте соединение и попробуйте ещё раз.", retry: "Попробовать ещё раз",
  // Server-side defaults for the case document behind a new space.
  caseTitle: "Семья · {name}",
  caseQuestion: "Кто мои родители, бабушки и дедушки и откуда наша семья?",
  birthYearText: "{year}",
  birthPlaceNote: "Место рождения: {place}",
} as const;

/** Operator-side strings: issuing start links from the owner's space. */
export const startLinkText = {
  title: "Пригласить нового человека",
  intro: "Ссылка создаёт отдельное пространство для каждого, кто по ней придёт. Чужие пространства друг другу не видны.",
  uses: "Сколько человек", days: "Сколько дней действует", label: "Для кого (видно только вам)",
  issue: "Создать ссылку", issued: "Ссылка создана. Она показана один раз: скопируйте её сейчас.",
  copy: "Скопировать", copied: "Скопировано",
  listTitle: "Выданные ссылки", used: "пришло {used} из {max}", until: "до {date}", revoked: "отозвана", revoke: "Отозвать",
  empty: "Ссылок пока нет.",
} as const;
