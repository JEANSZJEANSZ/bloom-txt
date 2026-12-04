import type { OccasionId } from './types';
import type { IconName } from './icons';

export type Occasion = {
	id: OccasionId;
	label: string;
	blurb: string;
	greeting: string;
	seal: string;
	/** Drawn icon for the seal; falls back to the text `seal` glyph. */
	icon?: IconName;
	hue: string;
};

export const OCCASIONS: Occasion[] = [
	{
		id: 'love',
		label: 'Love',
		blurb: 'A soft, rosy card',
		greeting: 'for someone I love',
		seal: '♥',
		icon: 'heart',
		hue: '#c45c7a',
	},
	{
		id: 'birthday',
		label: 'Birthday',
		blurb: 'Warm gold and cream',
		greeting: 'happy birthday',
		seal: '★',
		icon: 'star',
		hue: '#c4892a',
	},
	{
		id: 'thanks',
		label: 'Thank you',
		blurb: 'A sage little note',
		greeting: 'thank you',
		seal: '✿',
		icon: 'flower',
		hue: '#4f7a58',
	},
	{
		id: 'surprise',
		label: 'Surprise',
		blurb: 'Lilac, just because they should smile',
		greeting: 'a little surprise',
		seal: '!',
		hue: '#6b4d9a',
	},
	{
		id: 'because',
		label: 'Just because',
		blurb: 'A quiet sky-blue card',
		greeting: 'just because',
		seal: '·',
		hue: '#4a6d8c',
	},
];

export const OCCASION_BY_ID: Record<OccasionId, Occasion> = Object.fromEntries(
	OCCASIONS.map((o) => [o.id, o]),
) as Record<OccasionId, Occasion>;
