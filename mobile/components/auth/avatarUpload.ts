/**
 * This file makes the square photo of a worker on the phone: the picture from
 * the camera or the library, cut to its largest centred square, at the avatar
 * size. Android encodes WebP; iOS cannot, and gives a JPEG, which the bucket
 * takes too.
 */

import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import {
  AVATAR_QUALITY, AVATAR_SIZE, AvatarMime, centredSquare, decodeBase64, type AvatarFile, type CropSquare,
} from '@garage/shared';

/** Where the photo comes from. */
export enum AvatarSource {
  Camera = 'camera',
  Library = 'library',
}

/** Asks the system for a picture. Null when the person cancels or refuses the permission. */
export async function pickAvatarPicture(source: AvatarSource): Promise<ImagePicker.ImagePickerAsset | null> {
  const permission = source === AvatarSource.Camera
    ? await ImagePicker.requestCameraPermissionsAsync()
    : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    return null;
  }

  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 1,
  };
  const result = source === AvatarSource.Camera
    ? await ImagePicker.launchCameraAsync(options)
    : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled || !result.assets[0]) {
    return null;
  }

  return result.assets[0];
}

/** The picture as a small square, ready for the upload. */
export async function squareAvatar(asset: ImagePicker.ImagePickerAsset): Promise<AvatarFile> {
  const crop: CropSquare = centredSquare(asset.width, asset.height);
  const context = ImageManipulator.manipulate(asset.uri);
  context.crop({ originX: crop.originX, originY: crop.originY, width: crop.size, height: crop.size });
  context.resize({ width: AVATAR_SIZE, height: AVATAR_SIZE });
  const image = await context.renderAsync();

  const isWebp: boolean = Platform.OS === 'android';
  const saved = await image.saveAsync({
    format: isWebp ? SaveFormat.WEBP : SaveFormat.JPEG,
    compress: AVATAR_QUALITY,
    base64: true,
  });

  return {
    data: decodeBase64(saved.base64 ?? ''),
    mime: isWebp ? AvatarMime.Webp : AvatarMime.Jpeg,
  };
}
