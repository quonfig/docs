// Import the original mapper
import MDXComponents from "@theme-original/MDXComponents";

import Tabs from "@theme/Tabs";
import TabItem from "@theme/TabItem";

import Button from "../components/Button";
import HoverCard from "../components/HoverCard";
import Section from "../components/Section";
import TerminalAnimation from "../components/TerminalAnimation";

export default {
  // Re-use the default mapping
  ...MDXComponents,
  // Map tags to our custom components
  Button,
  HoverCard,
  Section,
  TerminalAnimation,
  Tabs,
  TabItem,
};
