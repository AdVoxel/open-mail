import React from 'react';

import type { VariantProps } from '@gluestack-ui/utils/nativewind-utils';
import { Platform, Text as RNText } from 'react-native';
import { textStyle } from './styles';

type ITextProps = React.ComponentProps<typeof RNText> &
  VariantProps<typeof textStyle>;

// Web: the base style's whitespace-pre-wrap (a class, made to outrank others by
// Tailwind's `important: 'html'`) beat react-native-web's one-line rule, so text
// meant to stay on one line wrapped. An inline style outranks the class.
const ONE_LINE_WEB = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as React.ComponentProps<typeof RNText>['style'];

const Text = React.forwardRef<React.ComponentRef<typeof RNText>, ITextProps>(
  function Text(
    {
      className,
      isTruncated,
      bold,
      underline,
      strikeThrough,
      size = 'md',
      sub,
      italic,
      highlight,
      style,
      ...props
    },
    ref
  ) {
    return (
      <RNText
        className={textStyle({
          isTruncated: isTruncated as boolean,
          bold: bold as boolean,
          underline: underline as boolean,
          strikeThrough: strikeThrough as boolean,
          size,
          sub: sub as boolean,
          italic: italic as boolean,
          highlight: highlight as boolean,
          class: className,
        })}
        {...props}
        style={Platform.OS === 'web' && props.numberOfLines === 1 ? [ONE_LINE_WEB, style] : style}
        ref={ref}
      />
    );
  }
);

Text.displayName = 'Text';

export { Text };
