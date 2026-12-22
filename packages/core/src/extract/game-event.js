export function gameEventPayload(descriptor, data) {
    return Object.fromEntries((descriptor.keys ?? []).map(({ name }, index) => [name,
        Object.entries(data.keys?.[index] ?? {}).find(([key]) => key.startsWith('val'))?.[1],
    ]));
}
